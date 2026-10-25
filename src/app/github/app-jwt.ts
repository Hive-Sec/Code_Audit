/**
 * JWT da GitHub App (RF-REP-01, KAN-43): autentica como a App em si, para
 * então trocar por um token de instalação. Sem dependência externa — mesmo
 * padrão de HMAC manual do webhook (github-signature.ts), aqui com
 * RS256 via node:crypto.
 */
import { createSign } from "node:crypto";

const HEADER = { alg: "RS256", typ: "JWT" };

function base64url(input: string | Buffer): string {
  const buf = typeof input === "string" ? Buffer.from(input, "utf8") : input;
  return buf.toString("base64url");
}

/**
 * `iat` com 60s de folga para trás absorve relógio adiantado do nosso lado;
 * `exp` a 9 minutos fica dentro do limite de 10 minutos do GitHub com
 * margem de sobra.
 */
export function signAppJwt(
  privateKeyPem: string,
  appId: string,
  now: Date = new Date(),
): string {
  const nowSec = Math.floor(now.getTime() / 1000);
  const claims = { iat: nowSec - 60, exp: nowSec + 9 * 60, iss: appId };
  const signingInput = `${base64url(JSON.stringify(HEADER))}.${base64url(
    JSON.stringify(claims),
  )}`;
  const signature = createSign("RSA-SHA256")
    .update(signingInput)
    .sign(privateKeyPem);
  return `${signingInput}.${base64url(signature)}`;
}
