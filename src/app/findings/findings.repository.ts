import type { Transaction } from "kysely";
import type { Finding } from "../../normalizer/normalize";
import { appendAudit } from "../audit/audit.repository";
import type { Database } from "../database/database";
import { sealEvidence } from "./evidence";

// RF-FND-05: ciclo de vida fechado do finding. "confirmado" não é um status
// próprio — é qualquer coisa que não seja o encerramento sem correção
// (false_positive/risk_accepted); avançar para in_fix já é a confirmação.
export const FINDING_STATUSES = [
  "open",
  "in_fix",
  "pr_opened",
  "fixed",
  "false_positive",
  "risk_accepted",
] as const;
export type FindingStatus = (typeof FINDING_STATUSES)[number];

// RF-FND-05: motivo de dispensa é lista fechada só quando o status fecha o
// finding sem corrigir.
const DISMISSAL_STATUSES: readonly FindingStatus[] = [
  "false_positive",
  "risk_accepted",
];

export interface FindingsContext {
  tenantId: string;
  jobId: string;
  repositoryId: string;
  /** Chave mestra da evidência (RN-32), já validada na subida. */
  masterKey: Buffer;
}

export interface FindingsRow {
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
}

/** Finding normalizado → linha de `findings` (seção 7). `first_seen_job` vem do histórico. */
export function toRow(
  f: Finding,
  ctx: FindingsContext,
  firstSeenJob: string = ctx.jobId,
): FindingsRow {
  return {
    id: f.id,
    tenant_id: ctx.tenantId,
    job_id: ctx.jobId,
    repository_id: ctx.repositoryId,
    fingerprint: f.fingerprint,
    source: f.source,
    rule_id: f.rule_id,
    title: f.title,
    severity: f.severity,
    cvss: f.cvss,
    file_path: f.file,
    line_start: f.line_start,
    line_end: f.line_end,
    evidence_enc: sealEvidence(
      ctx.masterKey,
      ctx.tenantId,
      f.fingerprint,
      f.evidence,
    ),
    impact: f.impact,
    fix_text: f.fix_text,
    confidence: f.confidence,
    status: "open",
    dismiss_reason: null,
    cwe: f.cwe ?? null,
    skill_id: f.skill_id ?? null,
    skill_version: f.skill_version ?? null,
    first_seen_job: firstSeenJob,
  };
}

export class InvalidFindingStatus extends Error {}

/**
 * Avança o ciclo de vida do finding (RF-FND-05). Marcar `false_positive` ou
 * `risk_accepted` sem motivo é recusado — a lista de motivos em si é fechada
 * do lado de quem aciona isto (console/CLI), não validada aqui, igual ao
 * `reason` de outras ações do operador neste projeto (texto não vazio).
 * Audita quem decidiu (operador ou usuário).
 */
export async function setFindingStatus(
  tx: Transaction<Database>,
  ctx: FindingsContext,
  input: {
    findingId: string;
    status: FindingStatus;
    actorId: string;
    actorType: "user" | "operator";
    dismissReason?: string;
  },
): Promise<void> {
  if (
    DISMISSAL_STATUSES.includes(input.status) &&
    (!input.dismissReason || input.dismissReason.trim() === "")
  ) {
    throw new InvalidFindingStatus(
      `dismissReason is required when marking a finding as ${input.status}`,
    );
  }
  await tx
    .updateTable("findings")
    .set({
      status: input.status,
      dismiss_reason: DISMISSAL_STATUSES.includes(input.status)
        ? (input.dismissReason as string)
        : null,
    })
    .where("tenant_id", "=", ctx.tenantId)
    .where("id", "=", input.findingId)
    .execute();
  await appendAudit(
    tx,
    { tenantId: ctx.tenantId },
    {
      actor_type: input.actorType,
      actor_id: input.actorId,
      action: "finding.status",
      target: input.findingId,
      job_id: ctx.jobId,
      params: { status: input.status, reason: input.dismissReason ?? null },
    },
  );
}

/**
 * Grava os findings do job. Roda dentro do TenantTx (RLS por transação, KAN-41):
 * a política aplica `tenant_id` sozinha, e o `unique (tenant_id, job_id, fingerprint)`
 * transforma achado repetido em no-op. RN-29: fingerprint já visto em job anterior
 * herda o `first_seen_job`, então continua sendo o mesmo finding persistente.
 */
export async function saveFindings(
  tx: Transaction<Database>,
  ctx: FindingsContext,
  findings: Finding[],
): Promise<number> {
  if (findings.length === 0) return 0;

  const prior = await tx
    .selectFrom("findings")
    .select(["fingerprint", "first_seen_job"])
    .where(
      "fingerprint",
      "in",
      findings.map((f) => f.fingerprint),
    )
    .orderBy("created_at", "asc")
    .execute();
  const firstSeen = new Map<string, string>();
  for (const p of prior) {
    if (!firstSeen.has(p.fingerprint)) {
      firstSeen.set(p.fingerprint, p.first_seen_job);
    }
  }

  const rows = findings.map((f) => toRow(f, ctx, firstSeen.get(f.fingerprint)));
  await tx
    .insertInto("findings")
    .values(rows)
    .onConflict((oc) =>
      oc.columns(["tenant_id", "job_id", "fingerprint"]).doNothing(),
    )
    .execute();
  return rows.length;
}
