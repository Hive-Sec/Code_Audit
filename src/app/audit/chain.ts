// Cadeia de hash da trilha de auditoria (RNF-30, KAN-54). Cada linha carrega o
// hash da anterior, e o hash é o sha256 da linha canônica. A linha canônica usa
// JSON com chaves ordenadas: o mesmo evento tem sempre o mesmo hash, em qualquer
// processo, sem depender da ordem de inserção no objeto.
import { createHash } from "node:crypto";

export type ActorType = "user" | "operator" | "system" | "agent";

export interface AuditEvent {
  tenant_id: string;
  seq: number;
  actor_type: ActorType;
  actor_id: string | null;
  action: string;
  target: string | null;
  job_id: string | null;
  params: unknown;
  result: unknown;
  /** Hora da ação em ISO 8601, enviada pela aplicação (não `now()` do banco). */
  created_at: string;
}

export interface ChainedEvent extends AuditEvent {
  prev_hash: string;
  hash: string;
}

/** Primeira linha da cadeia de um tenant. */
export const GENESIS = "0".repeat(64);

/** JSON estável: chaves ordenadas em todo objeto, `undefined` vira `null`. */
export function stableStringify(value: unknown): string {
  if (value === undefined) return "null";
  if (value === null || typeof value !== "object") return JSON.stringify(value);
  if (Array.isArray(value)) return `[${value.map(stableStringify).join(",")}]`;
  const entries = Object.entries(value as Record<string, unknown>)
    .filter(([, v]) => v !== undefined)
    .sort(([a], [b]) => (a < b ? -1 : 1))
    .map(([k, v]) => `${JSON.stringify(k)}:${stableStringify(v)}`);
  return `{${entries.join(",")}}`;
}

/** Corpo canônico do evento: os campos auditados, na ordem fixa do schema. */
export function canonicalLine(e: AuditEvent): string {
  return stableStringify({
    tenant_id: e.tenant_id,
    seq: e.seq,
    actor_type: e.actor_type,
    actor_id: e.actor_id,
    action: e.action,
    target: e.target,
    job_id: e.job_id,
    params: e.params,
    result: e.result,
    created_at: e.created_at,
  });
}

export const hashEvent = (prevHash: string, e: AuditEvent): string =>
  createHash("sha256")
    .update(`${prevHash}\n${canonicalLine(e)}`, "utf8")
    .digest("hex");

export type ChainCheck =
  | { ok: true }
  | { ok: false; seq: number; reason: string };

/**
 * Percorre a trilha na ordem de `seq` e confere três coisas: a linha aponta para
 * o hash da anterior, o hash recalculado bate com o gravado (nenhum campo foi
 * trocado) e as sequências são contíguas. Qualquer desvio diz em que `seq` parou.
 */
export function verifyChain(events: readonly ChainedEvent[]): ChainCheck {
  let prev = GENESIS;
  let expectedSeq: number | null = null;
  const tenant = events[0]?.tenant_id;
  for (const e of events) {
    if (e.tenant_id !== tenant) {
      return {
        ok: false,
        seq: e.seq,
        reason: "event belongs to another tenant",
      };
    }
    if (expectedSeq !== null && e.seq !== expectedSeq) {
      return { ok: false, seq: e.seq, reason: "sequence gap" };
    }
    if (e.prev_hash !== prev) {
      return { ok: false, seq: e.seq, reason: "broken link to previous event" };
    }
    if (hashEvent(e.prev_hash, e) !== e.hash) {
      return {
        ok: false,
        seq: e.seq,
        reason: "hash does not match the content",
      };
    }
    prev = e.hash;
    expectedSeq = e.seq + 1;
  }
  return { ok: true };
}

/** Encadeia um evento sobre um hash anterior já conhecido. */
export function chainFrom(prevHash: string, e: AuditEvent): ChainedEvent {
  return { ...e, prev_hash: prevHash, hash: hashEvent(prevHash, e) };
}

/** Encadeia um evento novo no fim da trilha já carregada. */
export const appendToChain = (
  events: readonly ChainedEvent[],
  e: AuditEvent,
): ChainedEvent => chainFrom(events.at(-1)?.hash ?? GENESIS, e);
