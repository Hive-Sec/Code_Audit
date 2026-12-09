import { Inject, Injectable, type OnApplicationShutdown } from "@nestjs/common";
import {
  type ColumnType,
  type Generated,
  Kysely,
  PostgresDialect,
  type Transaction,
  sql,
} from "kysely";
import { Pool } from "pg";
import { type AppConfig, CONFIG } from "../config/config";

// Tipos das tabelas usadas pelo esqueleto; o restante vem com as migrações seguintes.
export interface Database {
  tenants: {
    id: string;
    name: string;
    status: string;
    key_ref: string | null;
    quotas: unknown;
    created_at: Generated<Date>;
  };
  jobs: {
    id: string;
    tenant_id: string;
    repository_id: string;
    commit_sha: string;
    mode: string;
    status: string;
    scope: unknown;
    band: string;
    attempt: Generated<number>;
    max_attempts: number;
    claimed_by: string | null;
    heartbeat_at: Date | null;
    failure_code: string | null;
    prompt_version: string | null;
    catalog_version: string | null;
    tool_versions: unknown;
    model_ids: unknown;
    created_by: string | null;
    /** `Idempotency-Key` da criação pela API (0015); único por tenant e usuário. */
    idempotency_key: ColumnType<
      string | null,
      string | null | undefined,
      string | null
    >;
    reserved_credits: string;
    charged_credits: string | null;
    finished_at: Date | null;
    created_at: Generated<Date>;
  };
  users: {
    id: string;
    /** bigint: o driver devolve como string; nulo para usuário local (0013) */
    github_id: string | null;
    login: string;
    email: string | null;
    totp_enabled: Generated<boolean>;
    /** argon2id; nunca a senha em claro */
    password_hash: string | null;
    role: Generated<"admin" | "member">;
    must_change_password: Generated<boolean>;
    disabled_at: Date | null;
    created_at: Generated<Date>;
  };
  login_attempts: {
    /** bigserial: o driver devolve como string */
    id: Generated<string>;
    username: string;
    ip: string | null;
    created_at: Generated<Date>;
  };
  repositories: {
    id: string;
    tenant_id: string;
    /** bigint: o driver devolve como string; nulo para projeto local (0014) */
    github_id: string | null;
    full_name: string;
    visibility: string;
    default_branch: string;
    size_kb: string | null;
    band: string | null;
    /** Origem do código (0014): GitHub ou subdiretório de HIVE_PROJECTS_DIR. */
    source: Generated<"github" | "local">;
    /** Nome do subdiretório do projeto local; nulo para GitHub. */
    local_name: string | null;
    created_at: Generated<Date>;
  };
  job_events: {
    tenant_id: string;
    job_id: string;
    seq: number;
    type: string;
    code: string;
    /** preenchida pelo banco */
    created_at: Generated<Date>;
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
    dismiss_reason: string | null;
    cwe: string | null;
    skill_id: string | null;
    skill_version: string | null;
    first_seen_job: string;
    /** preenchida pelo banco */
    created_at: Generated<Date>;
  };
  audit_events: {
    tenant_id: string;
    /** bigint: o driver devolve como string */
    seq: string;
    actor_type: string;
    actor_id: string | null;
    action: string;
    target: string | null;
    job_id: string | null;
    params: unknown;
    result: unknown;
    created_at: Date;
    prev_hash: string;
    hash: string;
  };
  usage_meter: {
    id: Generated<string>;
    tenant_id: string;
    job_id: string;
    stage: string;
    model_id: string | null;
    input_tokens: number;
    output_tokens: number;
    cache_tokens: number;
    duration_ms: number;
    files_read: number;
    lines_read: number;
    findings_count: number;
    prs_opened: number;
    turns: Generated<number>;
    context_tokens: Generated<number>;
    prompt_version: string | null;
    pi_version: string | null;
    extension_version: string | null;
    skills: Generated<unknown>;
    created_at: Generated<Date>;
  };
  platform_kill_switch: {
    id: boolean;
    engaged: boolean;
    engaged_by: string | null;
    engaged_at: Date | null;
    reason: string | null;
    updated_at: Generated<Date>;
  };
  operator_sessions: {
    id: Generated<string>;
    operator_id: string;
    token_hash: string;
    created_at: Generated<Date>;
    expires_at: Date;
    revoked_at: Date | null;
    user_agent: string | null;
    ip: string | null;
  };
  job_transcript_events: {
    tenant_id: string;
    job_id: string;
    seq: number;
    kind: string;
    text: string;
    snippet_path: string | null;
    snippet_content: string | null;
    snippet_truncated: boolean | null;
    created_at: Generated<Date>;
  };
  break_glass_requests: {
    id: Generated<string>;
    tenant_id: string;
    requested_by: string;
    reason: string;
    requested_at: Generated<Date>;
    expires_at: Date;
    revoked_at: Date | null;
  };
  break_glass_approvals: {
    request_id: string;
    approver_id: string;
    approved_at: Generated<Date>;
  };
  credit_ledger: {
    id: Generated<string>;
    tenant_id: string;
    job_id: string | null;
    entry_type: string;
    /** bigint: o driver devolve como string */
    amount: string;
    reason: string | null;
    ref: string | null;
    created_by: string | null;
    created_at: Generated<Date>;
  };
  skill_benchmark_runs: {
    id: Generated<string>;
    skill_id: string;
    version: string;
    precision_score: number;
    recall_score: number;
    /** bigint: o driver devolve como string */
    total_tokens: string;
    cost_cents: number;
    created_at: Generated<Date>;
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
