/**
 * Mascaramento de segredos para a interface do operador (RS-01, RF-FND-04).
 * Segredos nunca são exibidos em texto plano nem no console, nem na linha do tempo.
 */

const KEEP = 2;

export function maskSecret(value: string, head = KEEP, tail = KEEP): string {
  if (!value) return "";
  if (value.length < head + tail + 4) return "***";
  return `${value.slice(0, head)}***${value.slice(-tail)}`;
}

const KNOWN_PREFIX =
  /^(?:AKIA|ASIA|gh[pous]_|github_pat_|glpat-|npm_|xox[abps]-|sk-|AIza|ya29\.)/;
const TOKEN = /[A-Za-z0-9+/_=.-]{8,}/g;

function calculateEntropy(s: string): number {
  const counts = new Map<string, number>();
  for (const ch of s) counts.set(ch, (counts.get(ch) ?? 0) + 1);
  let bits = 0;
  for (const n of counts.values()) {
    const p = n / s.length;
    bits -= p * Math.log2(p);
  }
  return bits;
}

export function looksSecret(token: string): boolean {
  if (token.length >= 16 && KNOWN_PREFIX.test(token)) return true;
  return (
    token.length >= 20 &&
    /[0-9]/.test(token) &&
    /[a-z]/i.test(token) &&
    calculateEntropy(token) >= 3.5
  );
}

/**
 * Sanitiza trechos livres de texto (linhas de log, descrições de ação, etc.),
 * substituindo qualquer token com características de segredo.
 */
export function sanitizeText(text: string, head = KEEP, tail = KEEP): string {
  if (!text) return "";
  return text.replace(TOKEN, (token) =>
    looksSecret(token) ? maskSecret(token, head, tail) : token,
  );
}
