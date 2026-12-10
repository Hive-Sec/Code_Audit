import { afterEach, describe, expect, test } from "bun:test";
import { showsDefaultPasswordBanner } from "../src/App";
import { ApiError } from "../src/api/client";
import {
  changePasswordErrorMessage,
  destinationAfterLogin,
  destinationAfterPasswordStep,
  loginErrorMessage,
  submitLogin,
} from "../src/auth/flow";
import { requireSession } from "../src/auth/session";
import { en } from "../src/i18n/en";
import {
  type FakeBrowser,
  installFakeBrowser,
  jsonResponse,
} from "./helpers/fake-browser";

let browser: FakeBrowser | undefined;
afterEach(() => {
  browser?.restore();
  browser = undefined;
});

function loginReturns(mustChangePassword: boolean) {
  browser = installFakeBrowser({ path: "/login" });
  browser.respond(() =>
    jsonResponse(200, {
      user: { id: "u-1", username: "admin", role: "admin", mustChangePassword },
    }),
  );
  return browser;
}

describe("KAN-16: login flow", () => {
  test("mustChangePassword leads to /change-password carrying next", async () => {
    const b = loginReturns(true);
    const destination = await submitLogin("admin", "admin", "/jobs/123");

    expect(destination).toBe(
      `/change-password?next=${encodeURIComponent("/jobs/123")}`,
    );
    expect(b.calls[0].url).toBe("/auth/login");
    expect(JSON.parse(String(b.calls[0].init.body))).toEqual({
      username: "admin",
      password: "admin",
    });
  });

  test("Skip on the change-password step goes to next", async () => {
    loginReturns(true);
    const destination = await submitLogin("admin", "admin", "/jobs/123");
    const next = new URL(destination, "http://console.test").searchParams.get(
      "next",
    );
    expect(destinationAfterPasswordStep(next)).toBe("/jobs/123");
  });

  test("without mustChangePassword it goes to next, or /projects by default", async () => {
    loginReturns(false);
    expect(await submitLogin("alice", "a-long-password", "/jobs")).toBe(
      "/jobs",
    );
    expect(await submitLogin("alice", "a-long-password", null)).toBe(
      "/projects",
    );
  });

  test("an external next is never followed after login", () => {
    expect(
      destinationAfterLogin(
        { mustChangePassword: false },
        "https://evil.example",
      ),
    ).toBe("/projects");
    expect(destinationAfterPasswordStep("//evil.example")).toBe("/projects");
  });

  test("401 and 429 have clear, distinct messages", () => {
    expect(
      loginErrorMessage(new ApiError(401, "invalid_credentials", "x")),
    ).toBe(en.login.invalidCredentials);
    expect(loginErrorMessage(new ApiError(429, "too_many_attempts", "x"))).toBe(
      en.login.tooManyAttempts,
    );
    expect(loginErrorMessage(new Error("network down"))).toBe(
      en.login.genericError,
    );
  });

  test("password policy errors show the API message", () => {
    expect(
      changePasswordErrorMessage(
        new ApiError(400, "weak_password", "password is too short"),
      ),
    ).toBe("Password is too short.");
    expect(changePasswordErrorMessage(new ApiError(500, "x", "boom"))).toBe(
      en.changePassword.genericError,
    );
  });
});

describe("KAN-16: route guard", () => {
  test("without a session it redirects to /login with the requested route", async () => {
    browser = installFakeBrowser({ path: "/jobs/123/findings" });
    browser.respond(() =>
      jsonResponse(401, {
        error: { code: "unauthenticated", message: "authentication required" },
      }),
    );
    const thrown = await requireSession({
      request: new Request("http://console.test/jobs/123/findings?tab=1"),
    }).catch((e) => e);

    expect(thrown).toBeInstanceOf(Response);
    expect(thrown.status).toBe(302);
    expect(thrown.headers.get("location")).toBe(
      `/login?next=${encodeURIComponent("/jobs/123/findings?tab=1")}`,
    );
    // O guard redireciona pelo roteador, não por navegação completa.
    expect(browser.assigned).toEqual([]);
  });

  test("with a session it returns the current user", async () => {
    const me = {
      id: "u-1",
      username: "admin",
      role: "admin",
      mustChangePassword: false,
      defaultPasswordInUse: false,
    };
    browser = installFakeBrowser({ path: "/projects" });
    browser.respond(() => jsonResponse(200, me));
    expect(
      await requireSession({
        request: new Request("http://console.test/projects"),
      }),
    ).toEqual(me as Awaited<ReturnType<typeof requireSession>>);
  });

  test("other API failures are not treated as logged out", async () => {
    browser = installFakeBrowser({ path: "/projects" });
    browser.respond(() =>
      jsonResponse(500, { error: { code: "internal", message: "boom" } }),
    );
    const thrown = await requireSession({
      request: new Request("http://console.test/projects"),
    }).catch((e) => e);
    expect(thrown).toBeInstanceOf(ApiError);
    expect(thrown.status).toBe(500);
  });
});

describe("KAN-16: default password banner", () => {
  test("shown only to admins while the default password is in use", () => {
    expect(
      showsDefaultPasswordBanner({ role: "admin", defaultPasswordInUse: true }),
    ).toBe(true);
    expect(
      showsDefaultPasswordBanner({
        role: "admin",
        defaultPasswordInUse: false,
      }),
    ).toBe(false);
    expect(
      showsDefaultPasswordBanner({
        role: "member",
        defaultPasswordInUse: true,
      }),
    ).toBe(false);
  });
});
