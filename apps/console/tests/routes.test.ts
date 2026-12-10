import { describe, expect, test } from "bun:test";
import type { RouteObject } from "react-router";
import { SESSION_ROUTE_ID } from "../src/auth/session";
import { routes } from "../src/router";

function paths(list: RouteObject[], prefix = ""): string[] {
  const out: string[] = [];
  for (const route of list) {
    const own = route.index
      ? prefix || "/"
      : route.path?.startsWith("/")
        ? route.path
        : `${prefix === "/" ? "" : prefix}/${route.path ?? ""}`;
    out.push(own);
    if (route.children) out.push(...paths(route.children, own));
  }
  return out;
}

describe("KAN-16: console routes", () => {
  const all = paths(routes);

  test("registers the spec routes", () => {
    for (const path of [
      "/login",
      "/change-password",
      "/projects",
      "/projects/:name/review",
      "/jobs",
      "/jobs/:id",
      "/jobs/:id/findings",
      "/jobs/:id/report",
      "/*",
    ]) {
      expect(all).toContain(path);
    }
  });

  test("Credits is not routed and the design showcase is dev-only", () => {
    expect(all.some((p) => p.includes("credits"))).toBe(false);
    // bun test não roda com import.meta.env.DEV do Vite.
    expect(all).not.toContain("/dev/design");
  });

  test("only /login lives outside the session guard", () => {
    const outside = routes.filter((r) => r.id !== SESSION_ROUTE_ID);
    expect(outside.map((r) => r.path)).toEqual(["/login"]);
    const guarded = routes.find((r) => r.id === SESSION_ROUTE_ID);
    expect(guarded?.loader).toBeDefined();
  });

  test("/ redirects to /projects", async () => {
    const guarded = routes.find((r) => r.id === SESSION_ROUTE_ID);
    const index = guarded?.children?.find((r) => r.index);
    const loader = index?.loader as () => Response;
    const response = loader();
    expect(response.status).toBe(302);
    expect(response.headers.get("location")).toBe("/projects");
  });

  test("/repos and its old subpaths redirect to /projects, inside the session guard", async () => {
    const guarded = routes.find((r) => r.id === SESSION_ROUTE_ID);
    for (const path of ["repos", "repos/*"]) {
      const route = guarded?.children?.find((r) => r.path === path);
      expect(route?.element).toBeUndefined();
      const loader = route?.loader as (args: { request: Request }) => Response;
      const response = loader({
        request: new Request("http://console.test/repos/repo-1/review?x=1"),
      });
      expect(response.status).toBe(302);
      expect(response.headers.get("location")).toBe("/projects?x=1");
    }
  });
});
