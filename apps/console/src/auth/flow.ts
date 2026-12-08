// Decisões do fluxo de login separadas das telas para testar sem DOM.
import { ApiError, type SessionUser, login, safeNext } from "../api/client";
import { en } from "../i18n/en";

export function changePasswordPath(next: string | null | undefined): string {
  return `/change-password?next=${encodeURIComponent(safeNext(next))}`;
}

/** Senha inicial: sugere a troca (com "Skip"); senão segue para `next`. */
export function destinationAfterLogin(
  user: Pick<SessionUser, "mustChangePassword">,
  next: string | null | undefined,
): string {
  return user.mustChangePassword ? changePasswordPath(next) : safeNext(next);
}

/** "Skip" e troca concluída seguem para onde o usuário queria ir. */
export function destinationAfterPasswordStep(
  next: string | null | undefined,
): string {
  return safeNext(next);
}

export async function submitLogin(
  username: string,
  password: string,
  next: string | null | undefined,
): Promise<string> {
  const user = await login(username, password);
  return destinationAfterLogin(user, next);
}

export function loginErrorMessage(error: unknown): string {
  if (error instanceof ApiError) {
    if (error.status === 401) return en.login.invalidCredentials;
    if (error.status === 429) return en.login.tooManyAttempts;
  }
  return en.login.genericError;
}

export function changePasswordErrorMessage(error: unknown): string {
  // 400 traz a regra da política violada (ou senha atual errada); a mensagem
  // da API já é em inglês, só ajustamos a primeira letra.
  if (error instanceof ApiError && error.status === 400 && error.message) {
    return `${error.message[0].toUpperCase()}${error.message.slice(1)}.`;
  }
  return en.changePassword.genericError;
}
