import { afterEach, describe, expect, test } from "bun:test";
import type { JobDetail, JobScope, JobStatus } from "../src/api/types";
import { en } from "../src/i18n/en";
import {
  SubmissionKey,
  approveRun,
  approveScope,
  bandCeiling,
  jobPath,
  reloadReview,
  reviewErrorMessage,
  stepForJob,
  submitReview,
} from "../src/utils/review-flow";
import {
  SCOPE_MAX_PATHS,
  type ScopeForm,
  checkScopePath,
  validateScopeForm,
} from "../src/utils/scope";
import {
  type FakeBrowser,
  type RecordedCall,
  installFakeBrowser,
  jsonResponse,
} from "./helpers/fake-browser";

// KAN-16 fase C: Review do projeto — escopo, criação em draft, gate 1, gate 2
// e navegação, com fetch simulado.

let browser: FakeBrowser | undefined;
afterEach(() => {
  browser?.restore();
  browser = undefined;
});

const JOB_ID = "8f2a1b9c-4e7d-41a2-9a3b-0c1d2e3f4a5b";

function job(status: JobStatus, extra: Partial<JobDetail> = {}): JobDetail {
  return {
    id: JOB_ID,
    status,
    mode: "scan",
    project: "api",
    band: "small",
    commitSha: null,
    failureCode: null,
    createdAt: "2026-12-10T10:00:00.000Z",
    finishedAt: null,
    scope: { preset: "full", include: [], exclude: [] },
    attempt: 0,
    maxAttempts: 3,
    stages: [],
    findingsCount: 0,
    ...extra,
  };
}

/** API simulada: o estado do job só muda pelas rotas de gate. */
function fakeJobsApi(options: { failCreateOnce?: boolean } = {}) {
  let status: JobStatus | null = null;
  let failCreate = options.failCreateOnce ?? false;
  browser = installFakeBrowser({
    cookie: "hive_csrf=csrf-1",
    path: "/projects/api/review",
  });
  browser.respond((call: RecordedCall) => {
    const method = call.init.method;
    if (method === "POST" && call.url === "/api/v1/projects/api/jobs") {
      if (failCreate) {
        failCreate = false;
        return jsonResponse(503, {
          error: { code: "unavailable", message: "try later" },
        });
      }
      status ??= "draft";
      return jsonResponse(201, { job: job(status) });
    }
    if (call.url === `/api/v1/jobs/${JOB_ID}/confirm-scope`) {
      if (status !== "draft") {
        return jsonResponse(409, {
          error: {
            code: "invalid_transition",
            message: `invalid transition ${status} -> awaiting_confirm`,
          },
        });
      }
      status = "awaiting_confirm";
      return jsonResponse(200, { job: job(status) });
    }
    if (call.url === `/api/v1/jobs/${JOB_ID}/confirm-run`) {
      if (status !== "awaiting_confirm") {
        return jsonResponse(409, {
          error: {
            code: "invalid_transition",
            message: `invalid transition ${status} -> queued`,
          },
        });
      }
      status = "queued";
      return jsonResponse(200, { job: job(status) });
    }
    if (method === "GET" && call.url === `/api/v1/jobs/${JOB_ID}`) {
      return jsonResponse(200, { job: job(status ?? "draft") });
    }
    return jsonResponse(404, { error: { code: "not_found", message: "x" } });
  });
  return {
    b: browser,
    setStatus: (s: JobStatus) => {
      status = s;
    },
  };
}

const FULL: ScopeForm = { preset: "full", include: "", exclude: "" };

describe("KAN-16: scope validation mirrors the backend", () => {
  test("full takes no paths; custom normalizes, dedupes and sorts", () => {
    expect(validateScopeForm({ ...FULL, include: "ignored" })).toEqual({
      ok: true,
      scope: { preset: "full", include: [], exclude: [] },
    });
    expect(
      validateScopeForm({
        preset: "custom",
        include: "src/\n lib/a.ts \n\nsrc",
        exclude: "src/vendor",
      }),
    ).toEqual({
      ok: true,
      scope: {
        preset: "custom",
        include: ["lib/a.ts", "src"],
        exclude: ["src/vendor"],
      },
    });
  });

  test("refuses traversal, absolute paths and characters outside the allowed set", () => {
    for (const bad of [
      "..",
      "../etc",
      "src/../../etc",
      "/etc/passwd",
      "src/*.ts",
      "src\\a",
      "a b",
      "src//a",
      "./src",
      "src/é",
    ]) {
      expect("error" in checkScopePath(bad)).toBe(true);
    }
    expect(checkScopePath("src/app_1.ts")).toEqual({ path: "src/app_1.ts" });
  });

  test("errors are reported per field and custom needs at least one path", () => {
    const result = validateScopeForm({
      preset: "custom",
      include: "../secret",
      exclude: "/abs",
    });
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.errors.include).toContain("../secret");
    expect(result.errors.exclude).toContain("/abs");

    expect(
      validateScopeForm({ preset: "custom", include: " \n", exclude: "" }),
    ).toEqual({
      ok: false,
      errors: { form: en.review.scopeErrors.customEmpty },
    });
  });

  test("accepts up to 200 paths per list", () => {
    const lines = (n: number) =>
      Array.from({ length: n }, (_, i) => `p${i}`).join("\n");
    expect(
      validateScopeForm({
        preset: "custom",
        include: lines(SCOPE_MAX_PATHS),
        exclude: "",
      }).ok,
    ).toBe(true);
    const tooMany = validateScopeForm({
      preset: "custom",
      include: lines(SCOPE_MAX_PATHS + 1),
      exclude: "",
    });
    expect(tooMany.ok).toBe(false);
  });

  test("an invalid form never reaches the API", async () => {
    const { b } = fakeJobsApi();
    const outcome = await submitReview(
      "api",
      { preset: "custom", include: "../x", exclude: "" },
      new SubmissionKey(),
    );
    expect(outcome.ok).toBe(false);
    expect(b.calls).toHaveLength(0);
  });
});

describe("KAN-16: review flow create → gate 1 → gate 2", () => {
  test("each step needs its own explicit call; nothing is confirmed automatically", async () => {
    const { b } = fakeJobsApi();

    const created = await submitReview("api", FULL, new SubmissionKey());
    expect(created.ok).toBe(true);
    if (!created.ok) return;
    // Só a criação: o job fica em draft no gate 1.
    expect(b.calls.map((c) => c.url)).toEqual(["/api/v1/projects/api/jobs"]);
    expect(created.step.kind).toBe("scope");
    expect(JSON.parse(String(b.calls[0]?.init.body))).toEqual({
      mode: "scan",
      scope: { preset: "full", include: [], exclude: [] },
    });
    expect(b.calls[0]?.headers["x-hive-csrf"]).toBe("csrf-1");
    if (created.step.kind !== "scope") return;

    const gate2 = await approveScope(created.step.job);
    expect(b.calls).toHaveLength(2);
    expect(b.calls[1]?.url).toBe(`/api/v1/jobs/${JOB_ID}/confirm-scope`);
    expect(b.calls[1]?.init.method).toBe("POST");
    expect(gate2.kind).toBe("run");
    if (gate2.kind !== "run") return;

    const done = await approveRun(gate2.job);
    expect(b.calls).toHaveLength(3);
    expect(b.calls[2]?.url).toBe(`/api/v1/jobs/${JOB_ID}/confirm-run`);
    expect(b.calls[2]?.headers["x-hive-csrf"]).toBe("csrf-1");
    expect(done).toEqual({ kind: "done", job: job("queued") });
    // A tela navega para o job quando o passo é "done".
    expect(jobPath(done.kind === "done" ? done.job.id : "")).toBe(
      `/jobs/${JOB_ID}`,
    );
  });

  test("the step follows the job status (no gate is skipped)", () => {
    expect(stepForJob(job("draft")).kind).toBe("scope");
    expect(stepForJob(job("awaiting_confirm")).kind).toBe("run");
    expect(stepForJob(job("queued")).kind).toBe("done");
  });

  test("gate 2 shows the band execution ceiling", () => {
    expect(bandCeiling("small")).toEqual({ maxTokens: 50_000, maxTurns: 15 });
    expect(bandCeiling("huge")).toBeNull();
    expect(bandCeiling("constructor")).toBeNull();
  });
});

describe("KAN-16: Idempotency-Key per form submission", () => {
  test("sent on create and reused when the same form is resubmitted", async () => {
    const { b } = fakeJobsApi({ failCreateOnce: true });
    const keys = new SubmissionKey();

    const first = await submitReview("api", FULL, keys).catch((e) => e);
    expect(first).toBeInstanceOf(Error);
    const retry = await submitReview("api", FULL, keys);
    expect(retry.ok).toBe(true);

    const sent = b.calls.map((c) => c.headers["idempotency-key"]);
    expect(sent).toHaveLength(2);
    expect(sent[0]).toMatch(
      /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/,
    );
    expect(sent[1]).toBe(sent[0]);
  });

  test("a changed form or a new submission after success gets a new key", () => {
    let n = 0;
    const keys = new SubmissionKey(() => `key-${++n}`);
    const full = (): JobScope => ({ preset: "full", include: [], exclude: [] });
    const custom = (): JobScope => ({
      preset: "custom",
      include: ["src"],
      exclude: [],
    });
    expect(keys.keyFor("api", full())).toBe("key-1");
    expect(keys.keyFor("api", full())).toBe("key-1");
    expect(keys.keyFor("api", custom())).toBe("key-2");
    expect(keys.keyFor("other", custom())).toBe("key-3");
    keys.reset();
    expect(keys.keyFor("other", custom())).toBe("key-4");
  });
});

describe("KAN-16: review errors", () => {
  test("409 explains the conflict and the job can be reloaded", async () => {
    const api = fakeJobsApi();
    const created = await submitReview("api", FULL, new SubmissionKey());
    if (!created.ok || created.step.kind !== "scope") throw new Error("setup");
    // Outro usuário (ou aba) já confirmou o gate 1.
    api.setStatus("awaiting_confirm");

    const error = await approveScope(created.step.job).catch((e) => e);
    const shown = reviewErrorMessage(error);
    expect(shown.conflict).toBe(true);
    expect(shown.message).toContain(en.review.errors.conflict);

    const reloaded = await reloadReview(JOB_ID);
    expect(reloaded.kind).toBe("run");
    expect(api.b.calls.at(-1)?.url).toBe(`/api/v1/jobs/${JOB_ID}`);
  });

  test("400 shows the server message; other failures stay generic", async () => {
    browser = installFakeBrowser({ cookie: "hive_csrf=c" });
    browser.respond(() =>
      jsonResponse(400, {
        error: {
          code: "invalid_request",
          message: "scope path has characters outside [A-Za-z0-9._/-]",
        },
      }),
    );
    const error = await submitReview("api", FULL, new SubmissionKey()).catch(
      (e) => e,
    );
    const shown = reviewErrorMessage(error);
    expect(shown.conflict).toBe(false);
    expect(shown.message).toContain(
      "scope path has characters outside [A-Za-z0-9._/-]",
    );
    expect(reviewErrorMessage(new Error("network")).message).toBe(
      en.review.errors.generic,
    );
  });

  test("the review screen texts mention no credits or balance", () => {
    const strings = JSON.stringify(
      Object.entries(en.review).filter(([key]) => key !== "errors"),
    );
    expect(strings.toLowerCase()).not.toMatch(/credit|balance/);
  });
});
