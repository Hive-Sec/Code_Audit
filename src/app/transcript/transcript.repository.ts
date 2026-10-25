// KAN-51: persiste e relê os eventos já filtrados (filter.ts) de um job. Uma
// linha por evento, em ordem de `seq` dentro do job — o worker grava sempre
// na ordem em que o Pi emitiu, então não há corrida de dois escritores no
// mesmo job (diferente da trilha de auditoria, que serializa por tenant).
import type { Transaction } from "kysely";
import type { Database } from "../database/database";
import type { FilteredTranscriptEvent } from "./filter";

export interface TranscriptContext {
  tenantId: string;
  jobId: string;
}

export interface StoredTranscriptEvent extends FilteredTranscriptEvent {
  seq: number;
  createdAt: Date;
}

interface Row {
  seq: number;
  kind: string;
  text: string;
  snippet_path: string | null;
  snippet_content: string | null;
  snippet_truncated: boolean | null;
  created_at: Date;
}

const toEvent = (r: Row): StoredTranscriptEvent => ({
  kind: r.kind as FilteredTranscriptEvent["kind"],
  text: r.text,
  codeSnippet: r.snippet_path
    ? {
        path: r.snippet_path,
        content: r.snippet_content ?? "",
        truncated: r.snippet_truncated ?? false,
      }
    : undefined,
  seq: r.seq,
  createdAt: r.created_at,
});

/** Grava o próximo evento da transcrição do job, na ordem em que chegou. */
export async function appendTranscriptEvent(
  tx: Transaction<Database>,
  ctx: TranscriptContext,
  event: FilteredTranscriptEvent,
): Promise<StoredTranscriptEvent> {
  // Filtro de tenant_id explícito, sem depender só da RLS (0007): a role que
  // roda em dev/CI (postgres, superusuário) tem BYPASSRLS, então a policy de
  // 0002/0007 não é de fato aplicada nesse ambiente (visto no KAN-50, mesma
  // classe de bug em kill-switch.ts).
  const last = await tx
    .selectFrom("job_transcript_events")
    .select(["seq"])
    .where("tenant_id", "=", ctx.tenantId)
    .where("job_id", "=", ctx.jobId)
    .orderBy("seq", "desc")
    .limit(1)
    .executeTakeFirst();
  const seq = (last?.seq ?? 0) + 1;
  const createdAt = new Date();
  await tx
    .insertInto("job_transcript_events")
    .values({
      tenant_id: ctx.tenantId,
      job_id: ctx.jobId,
      seq,
      kind: event.kind,
      text: event.text,
      snippet_path: event.codeSnippet?.path ?? null,
      snippet_content: event.codeSnippet?.content ?? null,
      snippet_truncated: event.codeSnippet?.truncated ?? null,
      created_at: createdAt,
    })
    .execute();
  return { ...event, seq, createdAt };
}

/** Eventos do job com `seq` maior que `afterSeq`, em ordem — a base do SSE. */
export async function listTranscriptEvents(
  tx: Transaction<Database>,
  ctx: TranscriptContext,
  afterSeq = 0,
): Promise<StoredTranscriptEvent[]> {
  const rows = await tx
    .selectFrom("job_transcript_events")
    .selectAll()
    .where("tenant_id", "=", ctx.tenantId)
    .where("job_id", "=", ctx.jobId)
    .where("seq", ">", afterSeq)
    .orderBy("seq", "asc")
    .execute();
  return rows.map((r) => toEvent(r as Row));
}
