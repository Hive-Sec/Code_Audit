import { afterEach, describe, expect, test } from "bun:test";
import { ApiError } from "../src/api/client";
import { getJob, listJobs } from "../src/api/jobs";
import type { JobDetail, JobSummary } from "../src/api/types";
import {
  EMPTY_HISTORY,
  appendPage,
  formatDate,
} from "../src/utils/job-history";
import {
  jobStatusLabel,
  jobStatusTone,
  jobSteps,
} from "../src/utils/job-status";
import {
  type FakeBrowser,
  installFakeBrowser,
  jsonResponse,
} from "./helpers/fake-browser";

// KAN-16 fase C: histórico paginado (GET /api/v1/jobs) e /jobs/:id mínimo
// (GET /api/v1/jobs/:id), com fetch simulado.

let browser: FakeBrowser | undefined;
afterEach(() => {
  browser?.restore();
  browser = undefined;
});

function summary(n: number, status = "completed"): JobSummary {
  return {
    id: `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`,
    status: status as JobSummary["status"],
    mode: "scan",
    project: `project-${n}`,
    band: "small",
    commitSha: null,
    failureCode: null,
    createdAt: `2026-12-${String(10 - n).padStart(2, "0")}T10:00:00.000Z`,
    finishedAt: null,
  };
}

describe("KAN-16: job history", () => {
  test("Load more asks for the next page with the cursor and appends it", async () => {
    browser = installFakeBrowser({ path: "/jobs" });
    browser.respond((call) =>
      call.url === "/api/v1/jobs"
        ? jsonResponse(200, {
            jobs: [summary(1), summary(2)],
            nextCursor: "abc_DEF-1",
          })
        : jsonResponse(200, {
            jobs: [summary(2), summary(3)],
            nextCursor: null,
          }),
    );

    let state = appendPage(EMPTY_HISTORY, await listJobs(null));
    expect(state.jobs.map((j) => j.project)).toEqual([
      "project-1",
      "project-2",
    ]);
    expect(state.nextCursor).toBe("abc_DEF-1");

    state = appendPage(state, await listJobs(state.nextCursor));
    expect(browser.calls.map((c) => c.url)).toEqual([
      "/api/v1/jobs",
      "/api/v1/jobs?cursor=abc_DEF-1",
    ]);
    // Mais recentes primeiro, sem duplicar o job repetido entre páginas.
    expect(state.jobs.map((j) => j.project)).toEqual([
      "project-1",
      "project-2",
      "project-3",
    ]);
    expect(state.nextCursor).toBeNull();
  });

  test("an empty history has no cursor", async () => {
    browser = installFakeBrowser();
    browser.respond(() => jsonResponse(200, { jobs: [], nextCursor: null }));
    expect(appendPage(EMPTY_HISTORY, await listJobs())).toEqual(EMPTY_HISTORY);
  });

  test("a failed page surfaces as ApiError (the screen offers Try again)", async () => {
    browser = installFakeBrowser();
    browser.respond(() =>
      jsonResponse(400, {
        error: { code: "invalid_request", message: "invalid cursor" },
      }),
    );
    const error = await listJobs("bad").catch((e) => e);
    expect(error).toBeInstanceOf(ApiError);
    expect(error.status).toBe(400);
  });

  test("states and dates are shown in words", () => {
    expect(jobStatusLabel("awaiting_confirm")).toBe(
      "Awaiting run confirmation",
    );
    expect(jobStatusLabel("failed")).toBe("Failed");
    expect(jobStatusTone("completed")).toBe("success");
    expect(jobStatusTone("failed")).toBe("critical");
    expect(formatDate("2026-12-10T10:05:59.123Z")).toBe("2026-12-10 10:05 UTC");
    expect(formatDate(null)).toBe("—");
  });
});

describe("KAN-16: minimal /jobs/:id", () => {
  const base: JobDetail = {
    ...summary(1, "failed"),
    failureCode: "scanner_failed",
    scope: { preset: "full", include: [], exclude: [] },
    attempt: 1,
    maxAttempts: 3,
    stages: [
      {
        seq: 1,
        type: "stage",
        code: "fetch_started",
        at: "2026-12-10T10:00:01Z",
      },
      { seq: 2, type: "stage", code: "fetch_done", at: "2026-12-10T10:00:02Z" },
      {
        seq: 3,
        type: "error",
        code: "scanner_failed",
        at: "2026-12-10T10:00:03Z",
      },
    ],
    findingsCount: 0,
  };

  test("reads the job by id", async () => {
    browser = installFakeBrowser();
    browser.respond(() => jsonResponse(200, { job: base }));
    expect(await getJob(base.id)).toEqual(base);
    expect(browser.calls[0]?.url).toBe(`/api/v1/jobs/${base.id}`);
  });

  test("a failed scan leaves later stages waiting instead of done", () => {
    expect(jobSteps(base)).toEqual([
      { label: "Scope", status: "done" },
      { label: "Scan", status: "pending" },
      { label: "Analysis", status: "pending" },
      { label: "Report", status: "pending" },
    ]);
  });

  test("draft waits at the scope gate; scanning is active; completed is all done", () => {
    expect(jobSteps({ ...base, status: "draft", stages: [] })[0]).toEqual({
      label: "Scope",
      status: "gate",
    });
    expect(jobSteps({ ...base, status: "scanning" })[1]).toEqual({
      label: "Scan",
      status: "active",
    });
    expect(
      jobSteps({ ...base, status: "completed" }).every(
        (s) => s.status === "done",
      ),
    ).toBe(true);
    expect(jobSteps({ ...base, mode: "fix" }).map((s) => s.label)).toContain(
      "Fix",
    );
  });
});
