// KAN-51 (RF-JOB-12 adaptado): o console recebe a transcrição por SSE, mas
// ainda não existe barramento de evento (mesmo "ainda sem consumidor" de
// pi-runner/admission.ts) — a ponte real é um polling por `seq` na tabela
// job_transcript_events. Este módulo isola essa decisão num avanço de
// cursor puro, para o controller Nest (quando o esqueleto HTTP de leitura de
// job existir) só embrulhar isto num Observable/interval.

export interface TranscriptCursor {
  since: number;
}

export const INITIAL_CURSOR: TranscriptCursor = { since: 0 };

/** Novo cursor após um lote de eventos lidos; nunca anda para trás. */
export function advanceCursor(
  cursor: TranscriptCursor,
  events: readonly { seq: number }[],
): TranscriptCursor {
  if (events.length === 0) return cursor;
  const maxSeq = Math.max(...events.map((e) => e.seq));
  return { since: Math.max(cursor.since, maxSeq) };
}
