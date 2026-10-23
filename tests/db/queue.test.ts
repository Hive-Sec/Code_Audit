import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { SQL } from "bun";
import { migrateUp } from "../../src/db/migrate";

// KAN-44: fila com FOR UPDATE SKIP LOCKED (runtime_claim, 0003) e devolução do
// job reivindicado e não concluído (runtime_requeue_stale, T-10).
const url = process.env.TEST_DATABASE_URL;
const safe = url !== undefined && /\/[^/?]*test[^/?]*(\?|$)/.test(url);
const real = safe ? describe : describe.skip;

const uuid = () => crypto.randomUUID();

type Claimed = {
  id: string;
  status: string;
  claimed_by: string | null;
  attempt: number;
};

real("fila de jobs (KAN-44, T-10)", () => {
  const tenants: string[] = [];
  const repos: Record<string, string> = {};
  const connections: SQL[] = [];
  let admin: SQL;

  const open = () => {
    const db = new SQL(url as string);
    connections.push(db);
    return db;
  };

  const seedJob = async (
    tenantId: string,
    status: string,
    attempt: number,
    maxAttempts = 3,
    createdAt = new Date(),
    heartbeatAt: Date | null = null,
  ) => {
    const id = uuid();
    await admin`insert into jobs (id, tenant_id, repository_id, commit_sha, mode, status, scope, band,
                                  max_attempts, reserved_credits, attempt, created_at, heartbeat_at)
                values (${id}, ${tenantId}, ${repos[tenantId]}, 'sha', 'scan', ${status},
                        '{}'::jsonb, 'S', ${maxAttempts}, 1, ${attempt}, ${createdAt}, ${heartbeatAt})`;
    return id;
  };

  const tenant = async (name: string) => {
    const id = uuid();
    const repo = uuid();
    await admin`insert into tenants (id, name) values (${id}, ${name})`;
    await admin`insert into repositories (id, tenant_id, github_id, full_name, visibility, default_branch)
                values (${repo}, ${id}, ${Math.floor(Math.random() * 1e9)}, ${`${name}/app`}, 'private', 'main')`;
    tenants.push(id);
    repos[id] = repo;
    return id;
  };

  beforeAll(async () => {
    admin = new SQL(url as string);
    await admin.unsafe(
      "drop schema if exists public cascade; create schema public;",
    );
    await migrateUp(admin as unknown as Parameters<typeof migrateUp>[0]);
    await tenant("a");
    await tenant("b");
  });

  afterAll(async () => {
    for (const db of connections) await db.close();
    await admin.close();
  });

  test("dois workers nunca pegam o mesmo job", async () => {
    await admin`truncate jobs cascade`;
    const [t1, t2] = tenants;
    await seedJob(t1, "queued", 0, 3, new Date(Date.now() - 2000));
    await seedJob(t2, "queued", 0, 3, new Date(Date.now() - 1000));

    const [a, b] = (await Promise.all([
      open()`select * from runtime_claim('worker-a')`,
      open()`select * from runtime_claim('worker-b')`,
    ])) as unknown as [Claimed[], Claimed[]];

    expect(a).toHaveLength(1);
    expect(b).toHaveLength(1);
    expect(a[0].id).not.toBe(b[0].id);
    expect([a[0].claimed_by, b[0].claimed_by].sort()).toEqual([
      "worker-a",
      "worker-b",
    ]);

    const rows: { id: string; status: string }[] =
      await admin`select id, status from jobs order by created_at`;
    expect(rows.map((r) => r.status)).toEqual(["claimed", "claimed"]);
  });

  test("um único job na fila é entregue a um só de três workers", async () => {
    await admin`truncate jobs cascade`;
    const job = await seedJob(tenants[0], "queued", 0);

    const claims = (await Promise.all([
      // conexões distintas = workers distintos disputando a mesma linha
      open()`select * from runtime_claim('w1')`,
      open()`select * from runtime_claim('w2')`,
      open()`select * from runtime_claim('w3')`,
    ])) as unknown as [Claimed[], Claimed[], Claimed[]];

    const won = claims.flat();
    expect(won).toHaveLength(1);
    expect(won[0].id).toBe(job);
    expect(won[0].attempt).toBe(1);
  });

  test("job reivindicado e sem heartbeat volta para a fila e pode ser pego de novo", async () => {
    await admin`truncate jobs cascade`;
    const job = await seedJob(
      tenants[0],
      "claimed",
      1,
      3,
      new Date(Date.now() - 60_000),
      new Date(Date.now() - 60_000),
    );

    const moved: { job_id: string; tenant_id: string; new_status: string }[] =
      await admin`select * from runtime_requeue_stale(30)`;
    expect(moved).toEqual([
      { job_id: job, tenant_id: tenants[0], new_status: "queued" },
    ]);

    const [row]: {
      status: string;
      claimed_by: string | null;
      attempt: number;
      finished_at: Date | null;
    }[] =
      await admin`select status, claimed_by, attempt, finished_at from jobs where id = ${job}`;
    expect(row).toEqual({
      status: "queued",
      claimed_by: null,
      attempt: 1,
      finished_at: null,
    });

    const [reclaimed] =
      (await open()`select * from runtime_claim('worker-a')`) as unknown as Claimed[];
    expect(reclaimed.id).toBe(job);
    expect(reclaimed.attempt).toBe(2);
  });

  test("heartbeat dentro da carência não devolve o job", async () => {
    await admin`truncate jobs cascade`;
    await seedJob(tenants[0], "scanning", 1, 3, new Date(), new Date());

    const moved: unknown[] =
      await admin`select * from runtime_requeue_stale(300)`;
    expect(moved).toEqual([]);
  });

  test("tentativas esgotadas viram failed em vez de voltar à fila", async () => {
    await admin`truncate jobs cascade`;
    const job = await seedJob(
      tenants[0],
      "analyzing",
      2,
      2,
      new Date(Date.now() - 60_000),
      new Date(Date.now() - 60_000),
    );

    const moved: { job_id: string; tenant_id: string; new_status: string }[] =
      await admin`select * from runtime_requeue_stale(30)`;
    expect(moved).toEqual([
      { job_id: job, tenant_id: tenants[0], new_status: "failed" },
    ]);

    const [row]: {
      status: string;
      failure_code: string | null;
      claimed_by: string | null;
      finished_at: Date | null;
    }[] =
      await admin`select status, failure_code, claimed_by, finished_at from jobs where id = ${job}`;
    expect(row.status).toBe("failed");
    expect(row.failure_code).toBe("heartbeat_lost");
    expect(row.claimed_by).toBeNull();
    expect(row.finished_at).not.toBeNull();
  });
});
