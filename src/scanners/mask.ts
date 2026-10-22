/**
 * Mascaramento de segredo (RF-FND-04, RN-33, T-03).
 *
 * A regra é única e vale para qualquer lugar onde um valor de segredo passe:
 * preserva só o começo e o fim, e o resto nunca volta. Não existe função neste
 * módulo que devolva o valor original.
 */

/** Caracteres preservados em cada ponta. */
const KEEP = 2;
/** Abaixo disso, as duas pontas já revelariam quase tudo. */
const MIN_LENGTH_TO_KEEP_ENDS = 8;

/** T-03: preserva só início e fim; o valor nunca é devolvido. */
export function maskSecret(value: string): string {
  if (value === "") return "";
  if (value.length < MIN_LENGTH_TO_KEEP_ENDS) return "***";
  return `${value.slice(0, KEEP)}***${value.slice(-KEEP)}`;
}

/** Prefixos conhecidos de credencial: o formato já basta, sem olhar entropia. */
const KNOWN_PREFIX =
  /^(?:AKIA|ASIA|gh[pous]_|github_pat_|glpat-|npm_|xox[abps]-|sk-|AIza|ya29\.)/;
const TOKEN = /[A-Za-z0-9+/_=.-]{8,}/g;

function entropy(s: string): number {
  const counts = new Map<string, number>();
  for (const ch of s) counts.set(ch, (counts.get(ch) ?? 0) + 1);
  let bits = 0;
  for (const n of counts.values()) {
    const p = n / s.length;
    bits -= p * Math.log2(p);
  }
  return bits;
}

function looksSecret(token: string): boolean {
  if (token.length >= 16 && KNOWN_PREFIX.test(token)) return true;
  // ponytail: heurística de entropia, não um classificador de segredo. Cobre
  // chave longa sem prefixo conhecido; se um valor do cliente escapar, o
  // caminho é baixar o limiar, não escrever regex por fornecedor.
  return (
    token.length >= 20 &&
    /[0-9]/.test(token) &&
    /[a-z]/i.test(token) &&
    entropy(token) >= 3.5
  );
}

/**
 * Mascara os segredos de um trecho livre (evidência escrita pelo agente, linha
 * de log, mensagem). Idempotente: um trecho já mascarado não muda de novo — o
 * `*` não está no alfabeto de um candidato.
 */
export function maskEvidence(text: string): string {
  return text.replace(TOKEN, (token) =>
    looksSecret(token) ? maskSecret(token) : token,
  );
}
