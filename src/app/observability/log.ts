import { maskEvidence } from "../../scanners/mask";

// KAN-55 (RNF-27): log estruturado com job_id e tenant_id, sem conteúdo de código
// nem de segredo. A defesa é estrutural: só escalar entra, texto é achatado em uma
// linha, cortado e passa pelo mesmo mascarador da evidência.

export type LogLevel = "debug" | "info" | "warn" | "error";

export type LogValue = string | number | boolean | null;
export type LogFields = Record<string, LogValue | undefined>;

/** Teto por campo: um trecho de código não cabe numa linha de log. */
const MAX_TEXT = 200;
/** Chave em snake_case, curta; qualquer outra é descartada. */
const KEY = /^[a-z][a-z0-9_]{0,31}$/;

/** Achata quebras de linha e mascara segredo; nunca devolve o valor original. */
export function scrubText(value: string): string {
  const flat = value.replace(/\s+/g, " ").trim();
  // ponytail: não existe detector de código aqui. Um trecho de uma linha dentro
  // do teto passa; a garantia de RNF-27 é o formato (escalar só, uma linha,
  // <=200) mais a varredura dos logs de um job de teste, que é a verificação que
  // a spec exige. Detector de código se um trecho escapar na varredura.
  return maskEvidence(flat).slice(0, MAX_TEXT);
}

/** Mantém só escalares; objeto e array são descartados em vez de serializados. */
export function scrubFields(
  fields: LogFields | undefined,
): Record<string, LogValue> {
  const out: Record<string, LogValue> = {};
  for (const [key, value] of Object.entries(fields ?? {})) {
    if (value === undefined || !KEY.test(key)) continue;
    if (typeof value === "string") {
      out[key] = scrubText(value);
      continue;
    }
    const kind = typeof value;
    if (kind === "number" || kind === "boolean") out[key] = value as LogValue;
  }
  return out;
}

/** Objeto do registro; separado da escrita para o teste não capturar stdout. */
export function logRecord(
  level: LogLevel,
  event: string,
  fields?: LogFields,
  now: () => Date = () => new Date(),
): Record<string, LogValue> {
  return {
    ts: now().toISOString(),
    level,
    event: scrubText(event),
    ...scrubFields(fields),
  };
}

/** Escreve uma linha JSON. Único ponto que toca stdout. */
export function logEvent(
  level: LogLevel,
  event: string,
  fields?: LogFields,
): void {
  process.stdout.write(`${JSON.stringify(logRecord(level, event, fields))}\n`);
}
