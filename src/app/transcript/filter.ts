// KAN-51 (RN-34): o worker filtra todo evento do Pi antes de guardar ou
// exibir — mascara segredo (RN-33, mesma regra de scanners/mask.ts) e corta
// qualquer trecho de código para uma evidência curta, nunca o arquivo nem o
// repositório inteiro. Módulo puro: chamado evento a evento pelo worker, antes
// de gravar em job_transcript_events.

import { maskEvidence } from "../../scanners/mask";

export type TranscriptEventKind =
  | "thought"
  | "tool_call"
  | "tool_result"
  | "message";

export interface RawCodeSnippet {
  path: string;
  content: string;
}

export interface RawTranscriptEvent {
  kind: TranscriptEventKind;
  text: string;
  codeSnippet?: RawCodeSnippet;
}

export interface FilteredCodeSnippet {
  path: string;
  content: string;
  truncated: boolean;
}

export interface FilteredTranscriptEvent {
  kind: TranscriptEventKind;
  text: string;
  codeSnippet?: FilteredCodeSnippet;
}

// RN-34 não fixa um número; isto é um teto de engenharia de partida, como
// DEFAULT_LIMITS em pi-runner/admission.ts — evidência é para contexto do
// operador, não para reconstruir o arquivo.
export const MAX_SNIPPET_LINES = 20;
export const MAX_SNIPPET_CHARS = 2000;

function truncateSnippet(content: string): {
  content: string;
  truncated: boolean;
} {
  const lines = content.split("\n");
  let truncated = lines.length > MAX_SNIPPET_LINES;
  let cut = lines.slice(0, MAX_SNIPPET_LINES).join("\n");
  if (cut.length > MAX_SNIPPET_CHARS) {
    cut = cut.slice(0, MAX_SNIPPET_CHARS);
    truncated = true;
  }
  return { content: cut, truncated };
}

/** Aplica a máscara de segredo e o corte de evidência curta a um evento do Pi. */
export function filterTranscriptEvent(
  raw: RawTranscriptEvent,
): FilteredTranscriptEvent {
  const filtered: FilteredTranscriptEvent = {
    kind: raw.kind,
    text: maskEvidence(raw.text),
  };
  if (raw.codeSnippet) {
    const { content, truncated } = truncateSnippet(
      maskEvidence(raw.codeSnippet.content),
    );
    filtered.codeSnippet = {
      path: raw.codeSnippet.path,
      content,
      truncated,
    };
  }
  return filtered;
}
