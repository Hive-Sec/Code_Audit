import type { Kysely, Transaction } from "kysely";
import { sql } from "kysely";
import { appendAudit } from "../app/audit/audit.repository";
import { type Database, TenantTx } from "../app/database/database";
import {
  type FindingsContext,
  saveFindings,
} from "../app/findings/findings.repository";
import { jobSource } from "../app/projects/local-repository";
import type {
  Confidence,
  Finding,
  Severity,
  Source,
} from "../normalizer/normalize";
import { assertSourceCommitSha } from "../runner/fetch";
import { maskEvidence } from "../scanners/mask";

/** Contratos da seção 8.3, como chegam pelo gRPC (nomes em camelCase). */
export interface Capacity {
  freeMemoryBytes?: number | string;
  swapFreeBytes?: number | string;
  psiSomeAvg10?: number;
  slots?: number;
}

export interface ClaimRequest {
  runtimeId: string;
  capacity?: Capacity;
}

export interface ClaimResponse {
  job?: Job;
}

export interface Job {
  id: string;
  tenantId: string;
  repositoryId: string;
  repositoryFullName: string;
  commitSha: string;
  mode: string;
  scopeJson: string;
  band: string;
  attempt: number;
  maxAttempts: number;
  promptVersion: string;
  catalogVersion: string;
  /** Vazio até a GitHub App existir (KAN-43). */
  readToken: string;
  allowedTools: string[];
  piPackage: string;
  modelRoute: string;
}

export interface HeartbeatRequest {
  runtimeId: string;
  jobId: string;
  stage: string;
  progressCode: string;
}

export interface HeartbeatResponse {
  continue: boolean;
  renewedReadToken: string;
  reason: string;
}

export interface JobEvent {
  seq: number;
  type: string;
  code: string;
}

export interface EventBatch {
  runtimeId: string;
  jobId: string;
  events: JobEvent[];
}

export interface ProtoFinding {
  id?: string;
  fingerprint: string;
  source: string;
  ruleId: string;
  title: string;
  severity: string;
  cvss?: number;
  file: string;
  lineStart: number;
  lineEnd: number;
  evidence: string;
  impact: string;
  fixText: string;
  confidence: string;
  patchId?: string;
  cwe?: string;
  skillId?: string;
  skillVersion?: string;
}

export interface Usage {
  tokensIn?: number | string;
  tokensOut?: number | string;
  tokensCache?: number | string;
  durationMs?: number | string;
  filesRead?: number | string;
  linesRead?: number | string;
}

export interface JobResult {
  runtimeId: string;
  jobId: string;
  findings: ProtoFinding[];
  patchCount?: number;
  usage?: Usage;
  toolVersions?: Record<string, string>;
  dbVersions?: Record<string, string>;
  discardReceipt?: string;
}

export interface FailRequest {
  runtimeId: string;
  jobId: string;
  failureCode: string;
}

export interface Ack {
  accepted: boolean;
  detail: string;
}

const LIVE = new Set(["claimed", "fetching", "scanning", "analyzing"]);
const FINAL = new Set(["completed", "failed", "canceled", "expired"]);

/** Heartbeat só continua enquanto o job está vivo: cancelamento e kill switch chegam aí. */
export function canContinue(status: string): boolean {
  return LIVE.has(status);
}

/** A API recusa result/fail de um runtime que não seja o dono atual do job. */
export function ownsJob(claimedBy: string | null, runtimeId: string): boolean {
  return claimedBy !== null && claimedBy === runtimeId;
}

/** Result repetido (retry do runtime) não pode duplicar finding nem reabrir o job. */
export function resultIsRepeat(status: string): boolean {
  return FINAL.has(status);
}

/**
 * KAN-95: o resultado só conclui um job que chegou à análise — ou ao SCAN,
 * no modo só scanners (sem chave de IA, ANALYZE pulado).
 */
export function acceptsResult(status: string): boolean {
  return status === "analyzing" || status === "scanning";
}

/** Comprovante de descarte (mesmo formato de `discardSandbox`). */
export interface DiscardReceiptPayload {
  jobId: string;
  receiptSha256: string;
  timestamp: string;
  purgedPaths: string[];
}

/**
 * Lê o comprovante enviado no result (JSON). Ausente, malformado ou de outro
 * job → `null`: o result é recusado em vez de concluir sem prova de descarte.
 */
export function parseDiscardReceipt(
  raw: string | undefined,
  jobId: string,
): DiscardReceiptPayload | null {
  if (!raw || raw.trim() === "") return null;
  let v: unknown;
  try {
    v = JSON.parse(raw);
  } catch {
    return null;
  }
  if (typeof v !== "object" || v === null) return null;
  const r = v as Record<string, unknown>;
  if (
    r.jobId !== jobId ||
    typeof r.receiptSha256 !== "string" ||
    !/^[0-9a-f]{64}$/.test(r.receiptSha256) ||
    typeof r.timestamp !== "string" ||
    !Array.isArray(r.purgedPaths) ||
    !r.purgedPaths.every((p) => typeof p === "string")
  ) {
    return null;
  }
  return {
    jobId,
    receiptSha256: r.receiptSha256,
    timestamp: r.timestamp,
    purgedPaths: r.purgedPaths as string[],
  };
}

const num = (v: unknown): number | null =>
  typeof v === "number" && Number.isFinite(v) ? v : null;

/** Finding do resultado → formato interno da seção 9.3. */
export function toFinding(f: ProtoFinding): Finding {
  return {
    id: f.id && f.id.length > 0 ? f.id : crypto.randomUUID(),
    fingerprint: f.fingerprint,
    source: f.source as Source,
    rule_id: f.ruleId,
    title: f.title,
    severity: f.severity as Severity,
    cvss: num(f.cvss),
    file: f.file,
    line_start: f.lineStart,
    line_end: f.lineEnd,
    // Última barreira antes do banco (RN-33): o runtime mascara na origem, mas
    // a evidência atravessa um processo e uma rede, então passa de novo.
    evidence: maskEvidence(f.evidence),
    impact: maskEvidence(f.impact),
    fix_text: maskEvidence(f.fixText),
    confidence: f.confidence as Confidence,
    patch_id: f.patchId && f.patchId.length > 0 ? f.patchId : null,
    ...(f.cwe ? { cwe: f.cwe } : {}),
    ...(f.skillId ? { skill_id: f.skillId } : {}),
    ...(f.skillVersion ? { skill_version: f.skillVersion } : {}),
  };
}

interface JobRow {
  id: string;
  tenant_id: string;
  repository_id: string;
  commit_sha: string;
  mode: string;
  scope: unknown;
  band: string;
  attempt: number;
  max_attempts: number;
  prompt_version: string | null;
  catalog_version: string | null;
}

export interface RuntimeServiceOptions {
  /** Mesma chave mestra da evidência (RN-32). */
  masterKey: Buffer;
  /** Prazo sem heartbeat antes de a varredura ser considerada perdida. */
  heartbeatGraceSeconds: number;
}

/**
 * Implementação dos contratos da seção 8.3 sobre o banco. Toda escrita por job
 * passa pelo TenantTx (RLS por transação); as três funções `runtime_*` são a
 * única porta que atravessa tenant, e devolvem o tenant daquele job.
 */
export class RuntimeService {
  private readonly tx: TenantTx;

  constructor(
    private readonly db: Kysely<Database>,
    private readonly opts: RuntimeServiceOptions,
  ) {
    this.tx = new TenantTx(db);
  }

  async claim(req: ClaimRequest): Promise<ClaimResponse> {
    const claimed = await sql<JobRow>`
      select * from runtime_claim(${req.runtimeId})
    `.execute(this.db);
    const row = claimed.rows[0];
    // Fila vazia: a função devolve um composite nulo, que vira uma linha de
    // nulos no `select * from` (ver tests/db/queue.test.ts).
    if (!row || !row.id) return {};

    const repo = await this.withTenant(row.tenant_id, (trx) =>
      trx
        .selectFrom("repositories")
        .select("full_name")
        .where("id", "=", row.repository_id)
        .executeTakeFirst(),
    );

    return {
      job: {
        id: row.id,
        tenantId: row.tenant_id,
        repositoryId: row.repository_id,
        repositoryFullName: repo?.full_name ?? "",
        commitSha: row.commit_sha,
        mode: row.mode,
        scopeJson: JSON.stringify(row.scope ?? {}),
        band: row.band,
        attempt: row.attempt,
        maxAttempts: row.max_attempts,
        promptVersion: row.prompt_version ?? "",
        catalogVersion: row.catalog_version ?? "",
        readToken: "",
        allowedTools: [],
        piPackage: "",
        modelRoute: "",
      },
    };
  }

  async heartbeat(req: HeartbeatRequest): Promise<HeartbeatResponse> {
    const owner = await this.owner(req.jobId);
    if (!owner || !ownsJob(owner.claimedBy, req.runtimeId)) {
      return { continue: false, renewedReadToken: "", reason: "not_owner" };
    }
    if (!canContinue(owner.status)) {
      return { continue: false, renewedReadToken: "", reason: owner.status };
    }
    const updated = await this.withTenant(owner.tenantId, (trx) =>
      trx
        .updateTable("jobs")
        .set({
          heartbeat_at: sql`now()`,
          ...(LIVE.has(req.stage) ? { status: req.stage } : {}),
        })
        .where("id", "=", req.jobId)
        // Recheca no próprio update: um cancelamento (API, kill switch) que
        // chegou depois do `owner()` não pode ser desfeito pelo heartbeat.
        .where("status", "in", [...LIVE])
        .where("claimed_by", "=", req.runtimeId)
        .executeTakeFirst(),
    );
    if (Number(updated.numUpdatedRows) === 0) {
      return { continue: false, renewedReadToken: "", reason: "not_live" };
    }
    // renovação do token de leitura entra com a GitHub App (KAN-43)
    return { continue: true, renewedReadToken: "", reason: "" };
  }

  async events(batch: EventBatch): Promise<Ack> {
    const owner = await this.owner(batch.jobId);
    if (!owner || !ownsJob(owner.claimedBy, batch.runtimeId)) {
      return { accepted: false, detail: "not_owner" };
    }
    if (batch.events.length === 0) return { accepted: true, detail: "" };
    await this.withTenant(owner.tenantId, async (trx) => {
      await trx
        .insertInto("job_events")
        .values(
          batch.events.map((e) => ({
            tenant_id: owner.tenantId,
            job_id: batch.jobId,
            seq: e.seq,
            type: e.type,
            code: e.code,
          })),
        )
        .onConflict((oc) => oc.columns(["job_id", "seq"]).doNothing())
        .execute();
      await trx
        .updateTable("jobs")
        .set({ heartbeat_at: sql`now()` })
        .where("id", "=", batch.jobId)
        .execute();
    });
    return { accepted: true, detail: "" };
  }

  async result(res: JobResult): Promise<Ack> {
    const owner = await this.owner(res.jobId);
    if (!owner || !ownsJob(owner.claimedBy, res.runtimeId)) {
      return { accepted: false, detail: "not_owner" };
    }
    // KAN-95 (RN-31): sem comprovante de descarte não há conclusão — a cópia
    // do código pode ainda existir.
    const receipt = parseDiscardReceipt(res.discardReceipt, res.jobId);
    if (!receipt) {
      return { accepted: false, detail: "missing_discard_receipt" };
    }
    if (resultIsRepeat(owner.status)) {
      return { accepted: true, detail: `already ${owner.status}` };
    }
    if (!acceptsResult(owner.status)) {
      return { accepted: false, detail: `invalid_state ${owner.status}` };
    }

    const findings = res.findings.map(toFinding);

    const done = await this.withTenant(owner.tenantId, async (trx) => {
      // Trava a linha: dois results concorrentes não gravam duas vezes.
      const job = await trx
        .selectFrom("jobs")
        .select(["repository_id", "status"])
        .where("id", "=", res.jobId)
        .where("tenant_id", "=", owner.tenantId)
        .forUpdate()
        .executeTakeFirstOrThrow();
      if (!acceptsResult(job.status)) return false;

      const ctx: FindingsContext = {
        tenantId: owner.tenantId,
        jobId: res.jobId,
        repositoryId: job.repository_id,
        masterKey: this.opts.masterKey,
      };
      await saveFindings(trx, ctx, findings);
      await trx
        .updateTable("jobs")
        .set({
          status: "completed",
          finished_at: sql`now()`,
          tool_versions: JSON.stringify({
            ...(res.toolVersions ?? {}),
            ...(res.dbVersions ?? {}),
          }),
        })
        .where("id", "=", res.jobId)
        .where("tenant_id", "=", owner.tenantId)
        .execute();
      await appendAudit(
        trx,
        { tenantId: owner.tenantId },
        {
          actor_type: "system",
          actor_id: res.runtimeId,
          action: "job.discard",
          target: res.jobId,
          job_id: res.jobId,
          params: receipt,
        },
      );
      return true;
    });
    if (!done) return { accepted: true, detail: "already finished" };

    return { accepted: true, detail: "" };
  }

  /**
   * KAN-95: grava a identidade do código auditado (HEAD do git ou manifesto
   * da cópia), validada conforme a origem do repositório do job.
   */
  async recordCommit(req: {
    runtimeId: string;
    jobId: string;
    commitSha: string;
  }): Promise<Ack> {
    const owner = await this.owner(req.jobId);
    if (!owner || !ownsJob(owner.claimedBy, req.runtimeId)) {
      return { accepted: false, detail: "not_owner" };
    }
    if (!canContinue(owner.status)) {
      return { accepted: false, detail: owner.status };
    }
    return this.withTenant(owner.tenantId, async (trx) => {
      const src = await jobSource(trx, owner.tenantId, req.jobId);
      if (!src) return { accepted: false, detail: "job_not_found" };
      let sha: string;
      try {
        sha = assertSourceCommitSha(req.commitSha, src.source);
      } catch {
        return { accepted: false, detail: "invalid_commit" };
      }
      await trx
        .updateTable("jobs")
        .set({ commit_sha: sha })
        .where("id", "=", req.jobId)
        .where("tenant_id", "=", owner.tenantId)
        .execute();
      return { accepted: true, detail: "" };
    });
  }

  /** KAN-95: origem do repositório do job (para o worker achar o projeto local). */
  async jobSource(job: { id: string; tenantId: string }) {
    return this.withTenant(job.tenantId, (trx) =>
      jobSource(trx, job.tenantId, job.id),
    );
  }

  async fail(req: FailRequest): Promise<Ack> {
    const owner = await this.owner(req.jobId);
    if (!owner || !ownsJob(owner.claimedBy, req.runtimeId)) {
      return { accepted: false, detail: "not_owner" };
    }
    if (resultIsRepeat(owner.status)) {
      return { accepted: true, detail: `already ${owner.status}` };
    }
    await this.withTenant(owner.tenantId, (trx) =>
      trx
        .updateTable("jobs")
        .set({
          status: "failed",
          failure_code: req.failureCode,
          finished_at: sql`now()`,
        })
        .where("id", "=", req.jobId)
        .execute(),
    );
    return { accepted: true, detail: "" };
  }

  /** Varre jobs sem heartbeat: volta para a fila e, passando de P-08, falha. */
  async requeueStale(): Promise<
    { jobId: string; tenantId: string; newStatus: string }[]
  > {
    const moved = await sql<{
      job_id: string;
      tenant_id: string;
      new_status: string;
    }>`
      select * from runtime_requeue_stale(${this.opts.heartbeatGraceSeconds})
    `.execute(this.db);
    return moved.rows.map((r) => ({
      jobId: r.job_id,
      tenantId: r.tenant_id,
      newStatus: r.new_status,
    }));
  }

  private async owner(jobId: string): Promise<{
    tenantId: string;
    claimedBy: string | null;
    status: string;
  } | null> {
    const res = await sql<{
      tenant_id: string;
      claimed_by: string | null;
      status: string;
    }>`select * from runtime_job_owner(${jobId})`.execute(this.db);
    const row = res.rows[0];
    if (!row) return null;
    return {
      tenantId: row.tenant_id,
      claimedBy: row.claimed_by,
      status: row.status,
    };
  }

  private withTenant<T>(
    tenantId: string,
    fn: (trx: Transaction<Database>) => Promise<T>,
  ): Promise<T> {
    return this.tx.run(tenantId, fn);
  }
}
