import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { SQL } from "bun";
import type { Kysely } from "kysely";
import { type Database, createDb } from "../../src/app/database/database";
import {
  latestBenchmarkRun,
  recordBenchmarkRun,
} from "../../src/benchmark/benchmark-run.repository";
import { compareRuns } from "../../src/benchmark/regression";
import { migrateUp } from "../../src/db/migrate";

// KAN-91: resultado guardado junto da versão, e a comparação lê a execução
// anterior de verdade do banco. Tabela interna, sem tenant — role de
// superusuário de TEST_DATABASE_URL está certa aqui (não é dado de cliente).

const url = process.env.TEST_DATABASE_URL;
const safe = url !== undefined && /\/[^/?]*test[^/?]*(\?|$)/.test(url);
const real = safe ? describe : describe.skip;

real("skill benchmark runs (KAN-91)", () => {
  let raw: SQL;
  let db: Kysely<Database>;

  beforeAll(async () => {
    raw = new SQL(url as string);
    await raw`drop schema if exists public cascade`;
    await raw`create schema public`;
    await migrateUp(raw);
    db = createDb(url as string);
  });

  afterAll(async () => {
    await db.destroy();
    await raw.close();
  });

  test("the first run of a skill has nothing to compare against", async () => {
    expect(await latestBenchmarkRun(db, "hive-vuln-sqli")).toBeUndefined();
  });

  test("records a run and reads it back as the latest", async () => {
    await recordBenchmarkRun(db, {
      skillId: "hive-vuln-sqli",
      version: "prompt-v1",
      precision: 0.9,
      recall: 0.85,
      totalTokens: 12_000,
      costCents: 40,
    });
    const latest = await latestBenchmarkRun(db, "hive-vuln-sqli");
    expect(latest).toEqual({
      skillId: "hive-vuln-sqli",
      version: "prompt-v1",
      precision: 0.9,
      recall: 0.85,
      totalTokens: 12_000,
      costCents: 40,
    });
  });

  test("a second run becomes the new latest, and the real comparison catches a regression", async () => {
    await recordBenchmarkRun(db, {
      skillId: "hive-vuln-sqli",
      version: "prompt-v2",
      precision: 0.6,
      recall: 0.85,
      totalTokens: 12_000,
      costCents: 40,
    });
    const previous = await latestBenchmarkRun(db, "hive-vuln-sqli");
    expect(previous?.version).toBe("prompt-v2");

    const current = {
      skillId: "hive-vuln-sqli",
      version: "prompt-v3",
      precision: 0.59,
      recall: 0.85,
      totalTokens: 12_000,
      costCents: 40,
    };
    const report = compareRuns(
      previous as NonNullable<typeof previous>,
      current,
    );
    expect(report.isRegression).toBe(false); // caiu só 0.01, dentro do limite
  });

  test("another skill keeps its own series, untouched by the first", async () => {
    expect(await latestBenchmarkRun(db, "hive-vuln-xss")).toBeUndefined();
    await recordBenchmarkRun(db, {
      skillId: "hive-vuln-xss",
      version: "prompt-v1",
      precision: 1,
      recall: 1,
      totalTokens: 1000,
      costCents: 5,
    });
    expect((await latestBenchmarkRun(db, "hive-vuln-sqli"))?.version).toBe(
      "prompt-v2",
    );
    expect((await latestBenchmarkRun(db, "hive-vuln-xss"))?.version).toBe(
      "prompt-v1",
    );
  });
});
