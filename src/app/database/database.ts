import { Inject, Injectable, type OnApplicationShutdown } from "@nestjs/common";
import { Kysely, PostgresDialect, type Transaction, sql } from "kysely";
import { Pool } from "pg";
import { type AppConfig, CONFIG } from "../config/config";

// Tipos das tabelas usadas pelo esqueleto; o restante vem com as migrações seguintes.
export interface Database {
  jobs: {
    id: string;
    tenant_id: string;
    status: string;
    created_at: Date;
  };
  findings: {
    id: string;
    tenant_id: string;
    job_id: string;
    repository_id: string;
    fingerprint: string;
    source: string;
    rule_id: string;
    title: string;
    severity: string;
    cvss: number | null;
    file_path: string;
    line_start: number;
    line_end: number;
    evidence_enc: Buffer;
    impact: string;
    fix_text: string;
    confidence: string;
    status: string;
    first_seen_job: string;
    created_at: Date;
  };
}

export const DB = Symbol("DB");

export function createDb(databaseUrl: string): Kysely<Database> {
  return new Kysely<Database>({
    dialect: new PostgresDialect({
      pool: new Pool({ connectionString: databaseUrl, max: 10 }),
    }),
  });
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

// Única porta de entrada para dados de cliente: toda leitura e escrita passa por
// uma transação com o tenant fixado por SET LOCAL (RLS, RF-TEN). O Bun não emite
// metadados de tipo dos decoradores, por isso cada parâmetro usa @Inject explícito.
@Injectable()
export class TenantTx implements OnApplicationShutdown {
  constructor(@Inject(DB) private readonly db: Kysely<Database>) {}

  async run<T>(
    tenantId: string,
    fn: (trx: Transaction<Database>) => Promise<T>,
  ): Promise<T> {
    if (!UUID.test(tenantId)) throw new Error("tenantId must be a UUID");
    return this.db.transaction().execute(async (trx) => {
      // set_config(..., true) vale só até o fim da transação (= SET LOCAL).
      await sql`select set_config('app.tenant_id', ${tenantId}, true)`.execute(
        trx,
      );
      return fn(trx);
    });
  }

  async onApplicationShutdown() {
    await this.db.destroy();
  }
}

export function dbProvider() {
  return {
    provide: DB,
    inject: [CONFIG],
    useFactory: (config: AppConfig) => createDb(config.databaseUrl),
  };
}
