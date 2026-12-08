/**
 * Senha local (KAN-75): política e hash. A senha em claro só passa por aqui;
 * nunca vai para log, trilha, resposta ou mensagem de erro.
 */

export const DEFAULT_ADMIN_PASSWORD = "admin";
export const MIN_PASSWORD_LENGTH = 12;
/** Teto só para não aceitar corpo gigante no hash; não é regra de força. */
export const MAX_PASSWORD_LENGTH = 1024;

export type PasswordPolicyViolation =
  | "too_short"
  | "too_long"
  | "equals_username"
  | "default_password";

/** Mensagens fixas: nenhuma repete a senha recebida. */
export const PASSWORD_POLICY_MESSAGES: Record<PasswordPolicyViolation, string> =
  {
    too_short: `password must have at least ${MIN_PASSWORD_LENGTH} characters`,
    too_long: `password must have at most ${MAX_PASSWORD_LENGTH} characters`,
    equals_username: "password must not be equal to the username",
    default_password: "password must not be the default password",
  };

/** Devolve a primeira regra violada, ou `null` se a senha é aceitável. */
export function checkPasswordPolicy(
  password: string,
  username: string,
): PasswordPolicyViolation | null {
  // Conta caracteres (code points), não unidades UTF-16.
  const length = [...password].length;
  if (length < MIN_PASSWORD_LENGTH) return "too_short";
  if (length > MAX_PASSWORD_LENGTH) return "too_long";
  if (password.toLowerCase() === username.toLowerCase()) {
    return "equals_username";
  }
  if (password.toLowerCase() === DEFAULT_ADMIN_PASSWORD) {
    return "default_password";
  }
  return null;
}

export function hashPassword(password: string): Promise<string> {
  return Bun.password.hash(password, { algorithm: "argon2id" });
}

export async function verifyPassword(
  password: string,
  hash: string | null,
): Promise<boolean> {
  if (!hash) return false;
  try {
    return await Bun.password.verify(password, hash);
  } catch {
    // Hash malformado no banco: falha fechada, sem vazar o motivo.
    return false;
  }
}

let dummyHash: Promise<string> | undefined;

/**
 * Login de usuário inexistente ainda paga um verify de argon2id, para o tempo
 * de resposta não revelar se o usuário existe.
 */
export async function burnPasswordVerify(password: string): Promise<void> {
  dummyHash ??= hashPassword(crypto.randomUUID());
  await verifyPassword(password, await dummyHash);
}

/** Senha vinda de arquivo (`__FILE`): remove só espaço/quebra de linha final. */
export function trimSecretFile(content: string): string {
  return content.replace(/\s+$/, "");
}
