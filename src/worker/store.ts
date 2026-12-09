// Persistência do worker fora do contrato do runtime (KAN-95): transcrição
// filtrada e medição de uso. Tudo pelo TenantTx (RLS por transação).
import type { Kysely } from "kysely";
import { type UsageEntry, recordUsage } from "../app/credits/meter";
import { type Database, TenantTx } from "../app/database/database";
import type { FilteredTranscriptEvent } from "../app/transcript/filter";
import { appendTranscriptEvent } from "../app/transcript/transcript.repository";

export interface WorkerStore {
  /** Já filtrado (RN-34): mascarado e com trecho curto. */
  appendTranscript(
    tenantId: string,
    jobId: string,
    event: FilteredTranscriptEvent,
  ): Promise<void>;
  recordUsage(
    tenantId: string,
    jobId: string,
    entry: UsageEntry,
  ): Promise<void>;
}

export function createWorkerStore(db: Kysely<Database>): WorkerStore {
  const tx = new TenantTx(db);
  return {
    async appendTranscript(tenantId, jobId, event) {
      await tx.run(tenantId, (trx) =>
        appendTranscriptEvent(trx, { tenantId, jobId }, event),
      );
    },
    async recordUsage(tenantId, jobId, entry) {
      await tx.run(tenantId, (trx) => recordUsage(trx, tenantId, jobId, entry));
    },
  };
}
