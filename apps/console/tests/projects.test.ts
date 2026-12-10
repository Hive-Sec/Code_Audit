import { afterEach, describe, expect, test } from "bun:test";
import { ApiError } from "../src/api/client";
import { listProjects } from "../src/api/projects";
import {
  formatBytes,
  projectReviewPath,
  projectsView,
  shortCommit,
} from "../src/utils/projects";
import {
  type FakeBrowser,
  installFakeBrowser,
  jsonResponse,
} from "./helpers/fake-browser";

// KAN-16 fase C: lista de projetos (GET /api/v1/projects) com fetch simulado.

let browser: FakeBrowser | undefined;
afterEach(() => {
  browser?.restore();
  browser = undefined;
});

const SHA = "31c3ca2f0e9d8c7b6a5f4e3d2c1b0a9f8e7d6c5b";

describe("KAN-16: projects list", () => {
  test("lists projects from the API with size, git flag and short commit", async () => {
    browser = installFakeBrowser({ path: "/projects" });
    browser.respond(() =>
      jsonResponse(200, {
        projects: [
          { name: "api", sizeBytes: 1536, isGitRepo: true, head: SHA },
          { name: "docs", sizeBytes: 42, isGitRepo: false, head: null },
        ],
      }),
    );
    const data = await listProjects();
    expect(browser.calls[0]?.url).toBe("/api/v1/projects");
    expect(browser.calls[0]?.init.method).toBe("GET");

    const view = projectsView(data);
    expect(view.kind).toBe("list");
    if (view.kind !== "list") return;
    expect(view.projects.map((p) => p.name)).toEqual(["api", "docs"]);
    expect(formatBytes(view.projects[0]?.sizeBytes ?? -1)).toBe("1.5 KB");
    expect(shortCommit(view.projects[0]?.head ?? null)).toBe("31c3ca2");
    expect(shortCommit(view.projects[1]?.head ?? null)).toBeNull();
    expect(projectReviewPath("api")).toBe("/projects/api/review");
  });

  test("an empty list is the empty state", async () => {
    browser = installFakeBrowser();
    browser.respond(() => jsonResponse(200, { projects: [] }));
    expect(projectsView(await listProjects())).toEqual({ kind: "empty" });
  });

  test("projects_dir_missing is its own warning, not an empty list", async () => {
    browser = installFakeBrowser();
    browser.respond(() =>
      jsonResponse(200, { projects: [], warning: "projects_dir_missing" }),
    );
    expect(projectsView(await listProjects())).toEqual({ kind: "missing" });
  });

  test("a server error surfaces as ApiError (the screen offers Try again)", async () => {
    browser = installFakeBrowser();
    browser.respond(() =>
      jsonResponse(500, { error: { code: "internal", message: "boom" } }),
    );
    const error = await listProjects().catch((e) => e);
    expect(error).toBeInstanceOf(ApiError);
    expect(error.status).toBe(500);
  });
});

describe("KAN-16: project formatting", () => {
  test("sizes are human readable", () => {
    expect(formatBytes(0)).toBe("0 B");
    expect(formatBytes(1023)).toBe("1023 B");
    expect(formatBytes(10 * 1024 * 1024)).toBe("10 MB");
    expect(formatBytes(-1)).toBe("—");
  });

  test("snapshot identities are shortened too", () => {
    expect(shortCommit(`snapshot:${"a".repeat(64)}`)).toBe("snapshot:aaaaaaa");
  });

  test("project names are encoded in the review path", () => {
    expect(projectReviewPath("my project")).toBe(
      "/projects/my%20project/review",
    );
  });
});
