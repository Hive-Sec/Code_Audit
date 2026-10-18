import { type Generated, Kysely, PostgresDialect, sql } from "kysely";
import { Pool } from "pg";
import { type Orm, type TenantQueries, URL_APP } from "./contract";

interface Database {
  jobs: {
    id: string;
    tenant_id: string;
    status: string;
    created_at: Generated<Date>;
  };
}

export function kyselyOrm(): Orm {
  const db = new Kysely<Database>({
    dialect: new PostgresDialect({
      pool: new Pool({ connectionString: URL_APP, max: 4 }),
    }),
  });

  const run = <T>(
    tenantId: string | null,
    fn: (q: TenantQueries) => Promise<T>,
  ) =>
    db.transaction().execute(async (trx) => {
      if (tenantId) {
        await sql`select set_config('app.tenant_id', ${tenantId}, true)`.execute(
          trx,
        );
      }
      const q: TenantQueries = {
        insertJob: async (id, tenant) => {
          await trx
            .insertInto("jobs")
            .values({ id, tenant_id: tenant, status: "queued" })
            .execute();
        },
        countJobs: async () => {
          const r = await trx
            .selectFrom("jobs")
            .select(sql<number>`count(*)::int`.as("n"))
            .executeTakeFirstOrThrow();
          return r.n;
        },
        claimOne: async () => {
          const row = await trx
            .selectFrom("jobs")
            .select("id")
            .where("status", "=", "queued")
            .orderBy("created_at")
            .limit(1)
            .forUpdate()
            .skipLocked()
            .executeTakeFirst();
          if (!row) return null;
          await trx
            .updateTable("jobs")
            .set({ status: "claimed" })
            .where("id", "=", row.id)
            .execute();
          return row.id;
        },
        sleep: (ms) => new Promise((r) => setTimeout(r, ms)),
      };
      return fn(q);
    });

  return {
    name: "kysely",
    inTenant: (t, fn) => run(t, fn),
    withoutTenant: (fn) => run(null, fn),
    close: () => db.destroy(),
  };
}
