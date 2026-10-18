import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import type { SQL } from "bun";

// Runner de migrações em SQL puro. Não depende de ORM (D-19 segue em aberto).
// Arquivos: NNNN_nome.up.sql e NNNN_nome.down.sql, aplicados em ordem.

export const MIGRATIONS_DIR = "db/migrations";

export interface Migration {
  version: string; // "0001_core"
  up: string;
  down: string;
}

const FILE = /^(\d{4}_[a-z0-9_]+)\.(up|down)\.sql$/;

export function loadMigrations(dir = MIGRATIONS_DIR): Migration[] {
  const parts = new Map<string, { up?: string; down?: string }>();
  for (const name of readdirSync(dir)) {
    const m = FILE.exec(name);
    if (!m) continue;
    const entry = parts.get(m[1] as string) ?? {};
    entry[m[2] as "up" | "down"] = readFileSync(join(dir, name), "utf8");
    parts.set(m[1] as string, entry);
  }
  return [...parts.entries()]
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([version, p]) => {
      // Migração sem volta não entra: o critério de aceite exige reversibilidade.
      if (!p.up || !p.down) {
        throw new Error(
          `migration ${version} needs both .up.sql and .down.sql`,
        );
      }
      return { version, up: p.up, down: p.down };
    });
}

const LOCK_KEY = 4_040_001; // advisory lock: evita duas execuções simultâneas

async function withLock<T>(db: SQL, fn: (tx: SQL) => Promise<T>): Promise<T> {
  return db.begin(async (tx) => {
    await tx`select pg_advisory_xact_lock(${LOCK_KEY})`;
    await tx`create table if not exists schema_migrations (
      version    text primary key,
      applied_at timestamptz not null default now()
    )`;
    return fn(tx as unknown as SQL);
  });
}

export async function migrateUp(
  db: SQL,
  dir = MIGRATIONS_DIR,
): Promise<string[]> {
  const all = loadMigrations(dir);
  return withLock(db, async (tx) => {
    const done = new Set(
      (await tx`select version from schema_migrations`).map(
        (r: { version: string }) => r.version,
      ),
    );
    const applied: string[] = [];
    for (const m of all) {
      if (done.has(m.version)) continue;
      await tx.unsafe(m.up);
      await tx`insert into schema_migrations (version) values (${m.version})`;
      applied.push(m.version);
    }
    return applied;
  });
}

// Reverte as `steps` últimas migrações aplicadas (padrão: uma).
export async function migrateDown(
  db: SQL,
  steps = 1,
  dir = MIGRATIONS_DIR,
): Promise<string[]> {
  const byVersion = new Map(loadMigrations(dir).map((m) => [m.version, m]));
  return withLock(db, async (tx) => {
    const rows: { version: string }[] =
      await tx`select version from schema_migrations order by version desc limit ${steps}`;
    const reverted: string[] = [];
    for (const { version } of rows) {
      const m = byVersion.get(version);
      if (!m) throw new Error(`applied migration ${version} has no file`);
      await tx.unsafe(m.down);
      await tx`delete from schema_migrations where version = ${version}`;
      reverted.push(version);
    }
    return reverted;
  });
}
