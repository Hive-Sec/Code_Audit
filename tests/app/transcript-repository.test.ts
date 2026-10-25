import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { SQL } from "bun";
import type { Kysely } from "kysely";
import {
  type Database,
  TenantTx,
  createDb,
} from "../../src/app/database/database";
import { filterTranscriptEvent } from "../../src/app/transcript/filter";
import {
  appendTranscriptEvent,
  listTranscriptEvents,
} from "../../src/app/transcript/transcript.repository";
import { migrateUp } from "../../src/db/migrate";

// KAN-51: grava e relê a transcrição filtrada de um job, isolada por tenant.

const url = process.env.TEST_DATABASE_URL;
const safe = url !== undefined && /\/[^/?]*test[^/?]*(\?|$)/.test(url);
const real = safe ? describe : describe.skip;

const uuid = () => crypto.randomUUID();

real("transcript event persistence (KAN-51)", () => {
  const tenant = uuid();
  const other = uuid();
  const repo = uuid();
  let admin: Kysely<Database>;
  let raw: SQL;
  let tx: TenantTx;

  const newJob = async (tenantId: string) => {
    const id = uuid();
    await admin
      .insertInto("jobs")
      .values({
        id,
        tenant_id: tenantId,
        repository_id: repo,
        commit_sha: "sha",
        mode: "scan",
        status: "analyzing",
        scope: {},
        band: "S",
        max_attempts: 3,
        attempt: 0,
        reserved_credits: "0",
        charged_credits: null,
        claimed_by: null,
        heartbeat_at: null,
      })
      .execute();
    return id;
  };

  beforeAll(async () => {
    raw = new SQL(url as string);
    await raw`drop schema if exists public cascade`;
    await raw`create schema public`;
    await migrateUp(raw);

    admin = createDb(url as string);
    await admin
      .insertInto("tenants")
      .values([
        { id: tenant, name: "a", status: "active", key_ref: null, quotas: {} },
        { id: other, name: "b", status: "active", key_ref: null, quotas: {} },
      ])
      .execute();
    await admin
      .insertInto("repositories")
      .values({
        id: repo,
        tenant_id: tenant,
        github_id: "1",
        full_name: "a/app",
        visibility: "private",
        default_branch: "main",
        size_kb: null,
        band: null,
      })
      .execute();
    tx = new TenantTx(admin);
  });

  afterAll(async () => {
    await admin.destroy();
    await raw.close();
  });

  test("events come back filtered, in seq order, after the given cursor", async () => {
    const jobId = await newJob(tenant);
    const ctx = { tenantId: tenant, jobId };

    await tx.run(tenant, (t) =>
      appendTranscriptEvent(
        t,
        ctx,
        filterTranscriptEvent({ kind: "thought", text: "reading config" }),
      ),
    );
    const second = await tx.run(tenant, (t) =>
      appendTranscriptEvent(
        t,
        ctx,
        filterTranscriptEvent({
          kind: "tool_result",
          text: "found secret ghp_abcdefghijklmnopqrstuvwxyz0123456789",
          codeSnippet: { path: "a.ts", content: "const a = 1;" },
        }),
      ),
    );
    await tx.run(tenant, (t) =>
      appendTranscriptEvent(
        t,
        ctx,
        filterTranscriptEvent({ kind: "message", text: "done" }),
      ),
    );

    const all = await tx.run(tenant, (t) => listTranscriptEvents(t, ctx));
    expect(all.map((e) => e.seq)).toEqual([1, 2, 3]);
    expect(all[1]?.text).not.toContain(
      "ghp_abcdefghijklmnopqrstuvwxyz0123456789",
    );
    expect(all[1]?.codeSnippet).toEqual({
      path: "a.ts",
      content: "const a = 1;",
      truncated: false,
    });

    const sinceSecond = await tx.run(tenant, (t) =>
      listTranscriptEvents(t, ctx, second.seq),
    );
    expect(sinceSecond.map((e) => e.seq)).toEqual([3]);
  });

  test("another tenant never sees this job's transcript (RLS)", async () => {
    const jobId = await newJob(tenant);
    const ctx = { tenantId: tenant, jobId };
    await tx.run(tenant, (t) =>
      appendTranscriptEvent(
        t,
        ctx,
        filterTranscriptEvent({ kind: "message", text: "hi" }),
      ),
    );

    const fromOther = await tx.run(other, (t) =>
      listTranscriptEvents(t, { tenantId: other, jobId }),
    );
    expect(fromOther).toEqual([]);
  });
});
