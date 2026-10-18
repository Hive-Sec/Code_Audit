import { PrismaPg } from "@prisma/adapter-pg";
import { type Orm, type TenantQueries, URL_APP } from "./contract";
import { PrismaClient } from "./generated/client";

export function prismaOrm(): Orm {
  const prisma = new PrismaClient({
    adapter: new PrismaPg({ connectionString: URL_APP, max: 4 }),
  });

  const run = <T>(
    tenantId: string | null,
    fn: (q: TenantQueries) => Promise<T>,
  ) =>
    prisma.$transaction(async (tx) => {
      if (tenantId) {
        await tx.$executeRaw`select set_config('app.tenant_id', ${tenantId}, true)`;
      }
      const q: TenantQueries = {
        insertJob: async (id, tenant) => {
          await tx.job.create({
            data: { id, tenantId: tenant, status: "queued" },
          });
        },
        countJobs: async () => tx.job.count(),
        claimOne: async () => {
          // O Prisma não tem SKIP LOCKED na API tipada: precisa de SQL cru.
          const rows = await tx.$queryRaw<{ id: string }[]>`
            select id from jobs where status = 'queued'
            order by created_at limit 1 for update skip locked`;
          const id = rows[0]?.id;
          if (!id) return null;
          await tx.job.update({ where: { id }, data: { status: "claimed" } });
          return id;
        },
        sleep: (ms) => new Promise((r) => setTimeout(r, ms)),
      };
      return fn(q);
    });

  return {
    name: "prisma",
    inTenant: (t, fn) => run(t, fn),
    withoutTenant: (fn) => run(null, fn),
    close: () => prisma.$disconnect(),
  };
}
