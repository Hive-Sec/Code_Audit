import { createHmac, timingSafeEqual } from "node:crypto";

// Confere o X-Hub-Signature-256 do GitHub sobre os bytes exatos do corpo. Por isso
// o app liga rawBody: reserializar o JSON mudaria os bytes e quebraria a assinatura.
export function verifyGithubSignature(
  secret: string,
  rawBody: Buffer,
  header: string | undefined,
): boolean {
  if (!header?.startsWith("sha256=")) return false;
  const expected = createHmac("sha256", secret).update(rawBody).digest();
  const given = Buffer.from(header.slice("sha256=".length), "hex");
  // Comprimento diferente (ou hex inválido) falha antes do timingSafeEqual, que lança.
  return given.length === expected.length && timingSafeEqual(given, expected);
}
