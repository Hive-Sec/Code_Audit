import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import {
  ApiError,
  changePassword,
  getMe,
  login,
  loginPath,
  logout,
  readCookie,
  safeNext,
} from "../src/api/client";
import {
  type FakeBrowser,
  installFakeBrowser,
  jsonResponse,
} from "./helpers/fake-browser";

const ME = {
  id: "u-1",
  username: "admin",
  role: "admin",
  mustChangePassword: false,
  defaultPasswordInUse: true,
};

let browser: FakeBrowser;

afterEach(() => browser.restore());

describe("KAN-16: HTTP client CSRF header", () => {
  beforeEach(() => {
    browser = installFakeBrowser({
      cookie: "theme=dark; hive_csrf=csrf-token-123; other=x",
      path: "/projects",
    });
  });

  test("mutations send x-hive-csrf from the hive_csrf cookie", async () => {
    browser.respond(() => new Response(null, { status: 204 }));
    await changePassword("old-password", "new-password-123");
    await logout();

    expect(browser.calls).toHaveLength(2);
    for (const call of browser.calls) {
      expect(call.init.method).toBe("POST");
      expect(call.headers["x-hive-csrf"]).toBe("csrf-token-123");
      expect(call.init.credentials).toBe("same-origin");
    }
    expect(browser.calls[0].url).toBe("/api/v1/me/password");
    expect(JSON.parse(String(browser.calls[0].init.body))).toEqual({
      currentPassword: "old-password",
      newPassword: "new-password-123",
    });
    expect(browser.calls[0].headers["content-type"]).toBe("application/json");
    expect(browser.calls[1].url).toBe("/auth/logout");
  });

  test("GET does not send the CSRF header", async () => {
    browser.respond(() => jsonResponse(200, ME));
    const me = await getMe();

    expect(me).toEqual(ME as typeof me);
    expect(browser.calls).toHaveLength(1);
    expect(browser.calls[0].init.method).toBe("GET");
    expect(browser.calls[0].headers["x-hive-csrf"]).toBeUndefined();
    expect(browser.calls[0].init.credentials).toBe("same-origin");
  });

  test("a mutation without the cookie sends no CSRF header (server rejects it)", async () => {
    browser.restore();
    browser = installFakeBrowser({ cookie: "" });
    browser.respond(() => new Response(null, { status: 204 }));
    await logout();
    expect(browser.calls[0].headers["x-hive-csrf"]).toBeUndefined();
  });

  test("readCookie decodes the value and ignores similar names", () => {
    expect(readCookie("hive_csrf", "xhive_csrf=no; hive_csrf=a%2Bb")).toBe(
      "a+b",
    );
    expect(readCookie("hive_csrf", "other=1")).toBeNull();
  });
});

describe("KAN-16: ApiError from the standard error format", () => {
  beforeEach(() => {
    browser = installFakeBrowser({ path: "/login" });
  });

  test("builds status, code and message from { error: { code, message } }", async () => {
    browser.respond(() =>
      jsonResponse(429, {
        error: {
          code: "too_many_attempts",
          message: "too many failed login attempts, try again later",
        },
      }),
    );
    const error = await login("admin", "wrong").catch((e) => e);
    expect(error).toBeInstanceOf(ApiError);
    expect(error.status).toBe(429);
    expect(error.code).toBe("too_many_attempts");
    expect(error.message).toBe(
      "too many failed login attempts, try again later",
    );
  });

  test("a body outside the format keeps the status with a generic code", async () => {
    browser.respond(
      () => new Response("<html>bad gateway</html>", { status: 502 }),
    );
    const error = await getMe().catch((e) => e);
    expect(error).toBeInstanceOf(ApiError);
    expect(error.status).toBe(502);
    expect(error.code).toBe("http_error");
  });

  test("login 401 is invalid_credentials and does not redirect", async () => {
    browser.respond(() =>
      jsonResponse(401, {
        error: {
          code: "invalid_credentials",
          message: "invalid username or password",
        },
      }),
    );
    const error = await login("admin", "wrong").catch((e) => e);
    expect(error.code).toBe("invalid_credentials");
    expect(browser.assigned).toEqual([]);
  });
});

describe("KAN-16: 401 redirects to /login?next=…", () => {
  test("a 401 outside login redirects with the current route in next", async () => {
    browser = installFakeBrowser({ path: "/jobs/123/findings?severity=high" });
    browser.respond(() =>
      jsonResponse(401, {
        error: { code: "unauthenticated", message: "authentication required" },
      }),
    );
    const error = await getMe().catch((e) => e);
    expect(error).toBeInstanceOf(ApiError);
    expect(error.status).toBe(401);
    expect(browser.assigned).toEqual([
      `/login?next=${encodeURIComponent("/jobs/123/findings?severity=high")}`,
    ]);
  });

  test("the session guard can opt out of the redirect", async () => {
    browser = installFakeBrowser({ path: "/projects" });
    browser.respond(() =>
      jsonResponse(401, {
        error: { code: "unauthenticated", message: "authentication required" },
      }),
    );
    await getMe({ redirectOnUnauthorized: false }).catch(() => undefined);
    expect(browser.assigned).toEqual([]);
  });

  test("next only accepts same-app paths (no open redirect)", () => {
    expect(safeNext("/jobs/1")).toBe("/jobs/1");
    expect(safeNext("https://evil.example")).toBe("/projects");
    expect(safeNext("//evil.example")).toBe("/projects");
    expect(safeNext("/\\evil.example")).toBe("/projects");
    expect(safeNext("/login?next=/x")).toBe("/projects");
    expect(safeNext(null)).toBe("/projects");
    expect(loginPath("//evil.example")).toBe("/login?next=%2Fprojects");
  });
});
