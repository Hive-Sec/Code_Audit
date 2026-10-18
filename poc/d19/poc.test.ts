import {
  afterAll,
  beforeAll,
  beforeEach,
  describe,
  expect,
  setDefaultTimeout,
  test,
} from "bun:test";
import { readFileSync } from "node:fs";
import { Client } from "pg";
import { A, B, type Orm, URL_ADMIN } from "./contract";
import { drizzleOrm } from "./orm-drizzle";
import { kyselyOrm } from "./orm-kysely";
import { prismaOrm } from "./orm-prisma";
import { typeormOrm } from "./orm-typeorm";

setDefaultTimeout(60_000);

const admin = new Client({ connectionString: URL_ADMIN });
const uuid = () => crypto.randomUUID();

beforeAll(async () => {
  await admin.connect();
  await admin.query(readFileSync("poc/d19/setup.sql", "utf8"));
});
afterAll(async () => {
  await admin.end();
});
beforeEach(async () => {
  await admin.query("truncate jobs");
});

const factories: [string, () => Promise<Orm> | Orm][] = [
  ["kysely", kyselyOrm],
  ["drizzle", drizzleOrm],
  ["typeorm", typeormOrm],
  ["prisma", prismaOrm],
];

for (const [name, make] of factories) {
  describe(`D-19 ${name}`, () => {
    let orm: Orm;
    beforeAll(async () => {
      orm = await make();
    });
    afterAll(async () => {
      await orm.close();
    });

    test("SET LOCAL per transaction isolates tenants through the ORM queries", async () => {
      await orm.inTenant(A, async (q) => {
        await q.insertJob(uuid(), A);
        await q.insertJob(uuid(), A);
      });
      await orm.inTenant(B, (q) => q.insertJob(uuid(), B));
      expect(await orm.inTenant(A, (q) => q.countJobs())).toBe(2);
      expect(await orm.inTenant(B, (q) => q.countJobs())).toBe(1);
    });

    test("a transaction that forgets the tenant sees nothing and cannot write", async () => {
      await orm.inTenant(A, (q) => q.insertJob(uuid(), A));
      expect(await orm.withoutTenant((q) => q.countJobs())).toBe(0);
      await expect(
        orm.withoutTenant((q) => q.insertJob(uuid(), A)),
      ).rejects.toThrow();
    });

    test("the tenant does not leak to the next use of a pooled connection", async () => {
      await orm.inTenant(A, (q) => q.insertJob(uuid(), A));
      for (let i = 0; i < 12; i++) {
        await orm.inTenant(A, (q) => q.countJobs());
        expect(await orm.withoutTenant((q) => q.countJobs())).toBe(0);
      }
    });

    test("a rolled back transaction leaves no tenant behind", async () => {
      await orm
        .inTenant(A, async (q) => {
          await q.insertJob(uuid(), A);
          throw new Error("boom");
        })
        .catch(() => {});
      expect(await orm.withoutTenant((q) => q.countJobs())).toBe(0);
      expect(await orm.inTenant(A, (q) => q.countJobs())).toBe(0);
    });

    test("SKIP LOCKED hands different rows to concurrent claimers", async () => {
      await orm.inTenant(A, async (q) => {
        await q.insertJob(uuid(), A);
        await q.insertJob(uuid(), A);
      });
      const claim = () =>
        orm.inTenant(A, async (q) => {
          const id = await q.claimOne();
          await q.sleep(400); // segura a transação aberta para forçar a disputa
          return id;
        });
      const ids = await Promise.all([claim(), claim(), claim()]);
      const got = ids.filter((x): x is string => x !== null);
      expect(got).toHaveLength(2);
      expect(new Set(got).size).toBe(2);
      expect(ids.filter((x) => x === null)).toHaveLength(1);
    });
  });
}
