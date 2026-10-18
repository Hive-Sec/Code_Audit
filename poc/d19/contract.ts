// Contrato que cada ORM precisa cumprir na PoC D-19.
export interface Orm {
  name: string;
  // Abre uma transação, fixa o tenant com set_config(..., true) (= SET LOCAL) e roda fn.
  inTenant<T>(
    tenantId: string,
    fn: (q: TenantQueries) => Promise<T>,
  ): Promise<T>;
  // Transação SEM definir tenant (simula esquecimento).
  withoutTenant<T>(fn: (q: TenantQueries) => Promise<T>): Promise<T>;
  close(): Promise<void>;
}

export interface TenantQueries {
  insertJob(id: string, tenantId: string): Promise<void>;
  countJobs(): Promise<number>;
  // SELECT ... FOR UPDATE SKIP LOCKED LIMIT 1 + marca como claimed; devolve o id ou null.
  claimOne(): Promise<string | null>;
  // Mantém a transação aberta (para provar a disputa de linhas).
  sleep(ms: number): Promise<void>;
}

export const A = "11111111-1111-1111-1111-111111111111";
export const B = "22222222-2222-2222-2222-222222222222";
export const URL_APP =
  process.env.POC_DATABASE_URL ??
  "postgres://hive_app:app@127.0.0.1:54329/hive_poc";
export const URL_ADMIN =
  process.env.POC_ADMIN_URL ??
  "postgres://postgres:dev@127.0.0.1:54329/hive_poc";
