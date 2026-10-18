import "reflect-metadata";
import { DataSource, EntitySchema } from "typeorm";
import { type Orm, type TenantQueries, URL_APP } from "./contract";

interface JobRow {
  id: string;
  tenantId: string;
  status: string;
  createdAt: Date;
}

const JobEntity = new EntitySchema<JobRow>({
  name: "Job",
  tableName: "jobs",
  columns: {
    id: { type: "uuid", primary: true },
    tenantId: { type: "uuid", name: "tenant_id" },
    status: { type: "text" },
    createdAt: { type: "timestamptz", name: "created_at", createDate: true },
  },
});

export async function typeormOrm(): Promise<Orm> {
  const ds = new DataSource({
    type: "postgres",
    url: URL_APP,
    entities: [JobEntity],
    extra: { max: 4 },
  });
  await ds.initialize();

  const run = <T>(
    tenantId: string | null,
    fn: (q: TenantQueries) => Promise<T>,
  ) =>
    ds.transaction(async (m) => {
      if (tenantId) {
        await m.query("select set_config('app.tenant_id', $1, true)", [
          tenantId,
        ]);
      }
      const q: TenantQueries = {
        insertJob: async (id, tenant) => {
          await m.insert(JobEntity, { id, tenantId: tenant, status: "queued" });
        },
        countJobs: async () => m.count(JobEntity),
        claimOne: async () => {
          const row = await m
            .createQueryBuilder(JobEntity, "j")
            .setLock("pessimistic_write")
            .setOnLocked("skip_locked")
            .where("j.status = :s", { s: "queued" })
            .orderBy("j.createdAt")
            .limit(1)
            .getOne();
          if (!row) return null;
          await m.update(JobEntity, { id: row.id }, { status: "claimed" });
          return row.id;
        },
        sleep: (ms) => new Promise((r) => setTimeout(r, ms)),
      };
      return fn(q);
    });

  return {
    name: "typeorm",
    inTenant: (t, fn) => run(t, fn),
    withoutTenant: (fn) => run(null, fn),
    close: () => ds.destroy(),
  };
}
