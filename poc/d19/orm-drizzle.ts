import { eq, sql } from "drizzle-orm";
import { drizzle } from "drizzle-orm/node-postgres";
import { pgTable, text, timestamp, uuid } from "drizzle-orm/pg-core";
import { Pool } from "pg";
import { type Orm, type TenantQueries, URL_APP } from "./contract";

const jobs = pgTable("jobs", {
  id: uuid("id").primaryKey(),
  tenantId: uuid("tenant_id").notNull(),
  status: text("status").notNull(),
  createdAt: timestamp("created_at", { withTimezone: true }).defaultNow(),
});

export function drizzleOrm(): Orm {
  const pool = new Pool({ connectionString: URL_APP, max: 4 });
  const db = drizzle(pool);

  const run = <T>(
    tenantId: string | null,
    fn: (q: TenantQueries) => Promise<T>,
  ) =>
    db.transaction(async (tx) => {
      if (tenantId) {
        await tx.execute(
          sql`select set_config('app.tenant_id', ${tenantId}, true)`,
        );
      }
      const q: TenantQueries = {
        insertJob: async (id, tenant) => {
          await tx
            .insert(jobs)
            .values({ id, tenantId: tenant, status: "queued" });
        },
        countJobs: async () => {
          const r = await tx
            .select({ n: sql<number>`count(*)::int` })
            .from(jobs);
          return r[0]?.n ?? 0;
        },
        claimOne: async () => {
          const rows = await tx
            .select({ id: jobs.id })
            .from(jobs)
            .where(eq(jobs.status, "queued"))
            .orderBy(jobs.createdAt)
            .limit(1)
            .for("update", { skipLocked: true });
          const id = rows[0]?.id;
          if (!id) return null;
          await tx
            .update(jobs)
            .set({ status: "claimed" })
            .where(eq(jobs.id, id));
          return id;
        },
        sleep: (ms) => new Promise((r) => setTimeout(r, ms)),
      };
      return fn(q);
    });

  return {
    name: "drizzle",
    inTenant: (t, fn) => run(t, fn),
    withoutTenant: (fn) => run(null, fn),
    close: () => pool.end(),
  };
}
