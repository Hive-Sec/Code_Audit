// Credenciais SINTÉTICAS para testes de detecção e mascaramento (KAN-109).
// Nenhum destes valores é segredo real. Cada um é montado em tempo de execução
// por concatenação de fragmentos para que o código-fonte nunca contenha o token
// inteiro no formato real (ghp_…, ghs_…, AKIA…, chave genérica de alta
// entropia) — assim o secret scanning do GitHub e scanners de terceiros não os
// alertam no repositório público. A string resultante em memória é idêntica,
// byte a byte, ao literal usado antes, então os testes exercitam o mesmo valor.

/** GitHub PAT sintético (gitleaks: github-pat). */
export const FAKE_GH_PAT_R2D9 = [
  "gh",
  "p_",
  "R2d9Xk3LmQ7vB5nT8yWc",
  "1ZaF4hJ6sPeU0gOi",
].join("");

/** GitHub PAT sintético (gitleaks: github-pat). */
export const FAKE_GH_PAT_7ZP1 = [
  "gh",
  "p_",
  "7zP1Wc8Lm2Qa9Tn5Rb4X",
  "y6Uv0eF3Hs8Jk1Mn",
].join("");

/** GitHub PAT sintético sequencial (gitleaks: github-pat). */
export const FAKE_GH_PAT_SEQ = [
  "gh",
  "p_",
  "0123456789abcdefghij",
  "ABCDEFGHIJ012345",
].join("");

/** GitHub PAT sintético alfabético (formato github-pat). */
export const FAKE_GH_PAT_ALPHA = [
  "gh",
  "p_",
  "abcdefghijklmnopqrst",
  "uvwxyz0123456789",
].join("");

/** Token de GitHub App sintético (gitleaks: github-app-token). */
export const FAKE_GH_APP_TOKEN = [
  "gh",
  "s_",
  "0123456789abcdefghij",
  "ABCDEFGHIJ012345",
].join("");

/** AWS access key ID sintético (gitleaks: aws-access-token). */
export const FAKE_AWS_KEY_ABCD = ["AK", "IA", "ABCDEFGH", "IJKLMNOP"].join("");

/** AWS access key ID sintético (gitleaks: aws-access-token). */
export const FAKE_AWS_KEY_J7Q2 = ["AK", "IA", "J7Q2XK5L", "M3NP4RTV"].join("");

/** Chave mestra de evidências sintética, 32 bytes em hex (gitleaks: generic-api-key). */
export const FAKE_EVIDENCE_MASTER_KEY =
  "00112233445566778899aabbccddeeff".repeat(2);

/** Segredo de webhook sintético (gitleaks: generic-api-key). */
export const FAKE_WEBHOOK_SECRET = ["test-webhook-", "secret-", "123456"].join(
  "",
);
