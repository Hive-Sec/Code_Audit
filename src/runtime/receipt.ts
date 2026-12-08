import { createHash } from "node:crypto";

// KAN-96 (RF-JOB-11, RN-31): comprovante de limpeza que o worker (VPS B) manda
// à API (VPS A). O mesmo módulo gera e confere, para os dois lados nunca
// divergirem no formato canônico.
//
// O sha256 prova integridade e amarra o comprovante a job, runtime e propósito:
// um comprovante de fim de job não serve como confirmação de exclusão, nem o de
// outro job. A autenticidade de quem envia vem do mTLS da borda gRPC, não daqui.

export const RECEIPT_VERSION = "hive.cleanup.v1";

export type CleanupPurpose = "job_end" | "deletion";
export const CLEANUP_PURPOSES: readonly CleanupPurpose[] = [
  "job_end",
  "deletion",
];

export interface CleanupReceipt {
  jobId: string;
  runtimeId: string;
  purpose: CleanupPurpose;
  /** ISO-8601 em UTC, gerado pelo worker no momento da remoção. */
  purgedAt: string;
  /** Diretórios removidos; 0 quando já não havia nada (repetição). */
  purgedCount: number;
  receiptSha256: string;
}

export type ReceiptFields = Omit<CleanupReceipt, "receiptSha256">;

const UUID =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;

export const isUuid = (v: string): boolean => UUID.test(v);

/** Forma canônica: array em ordem fixa, sem depender da ordem de chaves. */
export function receiptDigest(f: ReceiptFields): string {
  return createHash("sha256")
    .update(
      JSON.stringify([
        RECEIPT_VERSION,
        f.jobId,
        f.runtimeId,
        f.purpose,
        f.purgedAt,
        f.purgedCount,
      ]),
    )
    .digest("hex");
}

export function buildReceipt(f: ReceiptFields): CleanupReceipt {
  return { ...f, receiptSha256: receiptDigest(f) };
}

export interface ReceiptExpectation {
  jobId: string;
  runtimeId: string;
  purpose: CleanupPurpose;
  /** Agora, do lado de quem confere. */
  now: Date;
  /** Folga para relógio adiantado da VPS B. */
  maxClockSkewMs?: number;
}

export type ReceiptCheck = { ok: true } | { ok: false; reason: string };

/** Confere o comprovante; qualquer dúvida é recusa (falha fechada). */
export function verifyReceipt(
  r: CleanupReceipt,
  expected: ReceiptExpectation,
): ReceiptCheck {
  if (!isUuid(r.jobId) || r.jobId !== expected.jobId) {
    return { ok: false, reason: "job_mismatch" };
  }
  if (r.runtimeId.length === 0 || r.runtimeId !== expected.runtimeId) {
    return { ok: false, reason: "runtime_mismatch" };
  }
  if (r.purpose !== expected.purpose) {
    return { ok: false, reason: "purpose_mismatch" };
  }
  if (!Number.isInteger(r.purgedCount) || r.purgedCount < 0) {
    return { ok: false, reason: "invalid_count" };
  }
  const at = Date.parse(r.purgedAt);
  if (Number.isNaN(at) || new Date(at).toISOString() !== r.purgedAt) {
    return { ok: false, reason: "invalid_timestamp" };
  }
  const skew = expected.maxClockSkewMs ?? 5 * 60_000;
  if (at > expected.now.getTime() + skew) {
    return { ok: false, reason: "timestamp_in_future" };
  }
  if (!/^[0-9a-f]{64}$/.test(r.receiptSha256)) {
    return { ok: false, reason: "invalid_digest" };
  }
  if (receiptDigest(r) !== r.receiptSha256) {
    return { ok: false, reason: "digest_mismatch" };
  }
  return { ok: true };
}
