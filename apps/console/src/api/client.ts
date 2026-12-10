// Cliente HTTP do console (KAN-16, fase B). Mesma origem que a API: o cookie
// de sessão (HttpOnly) vai sozinho; nas mutações mandamos o cabeçalho CSRF com
// o valor do cookie legível `hive_csrf` (double submit).

export const CSRF_COOKIE = "hive_csrf";
export const CSRF_HEADER = "x-hive-csrf";

export type Role = "admin" | "member";

export interface SessionUser {
  id: string;
  username: string;
  role: Role;
  mustChangePassword: boolean;
}

export interface Me extends SessionUser {
  defaultPasswordInUse: boolean;
}

export class ApiError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    message: string,
  ) {
    super(message);
    this.name = "ApiError";
  }
}

const MUTATING = new Set(["POST", "PUT", "PATCH", "DELETE"]);

export function readCookie(
  name: string,
  cookieHeader: string | undefined = globalThis.document?.cookie,
): string | null {
  if (!cookieHeader) return null;
  for (const part of cookieHeader.split(";")) {
    const eq = part.indexOf("=");
    if (eq === -1) continue;
    if (part.slice(0, eq).trim() !== name) continue;
    const raw = part.slice(eq + 1).trim();
    try {
      return decodeURIComponent(raw);
    } catch {
      return raw;
    }
  }
  return null;
}

/**
 * Aceita só caminhos relativos da própria aplicação: bloqueia URL absoluta,
 * `//host` e `/\host` (open redirect) e evita voltar para o próprio login.
 */
export function safeNext(next: string | null | undefined): string {
  const fallback = "/projects";
  if (!next || !next.startsWith("/")) return fallback;
  if (next.startsWith("//") || next.startsWith("/\\")) return fallback;
  if (next === "/login" || next.startsWith("/login?")) return fallback;
  return next;
}

export function loginPath(next: string): string {
  const target = safeNext(next);
  return `/login?next=${encodeURIComponent(target)}`;
}

function currentLocation(): string {
  const loc = globalThis.window?.location;
  if (!loc) return "/";
  return `${loc.pathname}${loc.search}${loc.hash}`;
}

type UnauthorizedHandler = (next: string) => void;

// Padrão: navegação completa. main.tsx troca pelo navigate do roteador.
let unauthorizedHandler: UnauthorizedHandler = (next) => {
  globalThis.window?.location.assign(loginPath(next));
};

export function setUnauthorizedHandler(handler: UnauthorizedHandler): void {
  unauthorizedHandler = handler;
}

interface RequestOptions {
  method?: string;
  body?: unknown;
  /** Cabeçalhos extras (ex.: Idempotency-Key); não substituem CSRF nem accept. */
  headers?: Record<string, string>;
  /** false: devolve o 401 como ApiError sem redirecionar (login e guarda de rota). */
  redirectOnUnauthorized?: boolean;
}

async function toApiError(res: Response): Promise<ApiError> {
  let code = "http_error";
  let message = `request failed with status ${res.status}`;
  try {
    const data = (await res.json()) as {
      error?: { code?: unknown; message?: unknown };
    };
    if (typeof data?.error?.code === "string") code = data.error.code;
    if (typeof data?.error?.message === "string") message = data.error.message;
  } catch {
    // Corpo fora do formato padrão: mantém o erro genérico com o status.
  }
  return new ApiError(res.status, code, message);
}

export async function request<T>(
  path: string,
  options: RequestOptions = {},
): Promise<T> {
  const method = (options.method ?? "GET").toUpperCase();
  const headers: Record<string, string> = {
    ...options.headers,
    accept: "application/json",
  };
  if (options.body !== undefined) headers["content-type"] = "application/json";
  if (MUTATING.has(method)) {
    const csrf = readCookie(CSRF_COOKIE);
    if (csrf) headers[CSRF_HEADER] = csrf;
  }

  const res = await fetch(path, {
    method,
    headers,
    credentials: "same-origin",
    body: options.body === undefined ? undefined : JSON.stringify(options.body),
  });

  if (!res.ok) {
    const error = await toApiError(res);
    if (res.status === 401 && options.redirectOnUnauthorized !== false) {
      unauthorizedHandler(currentLocation());
    }
    throw error;
  }
  if (res.status === 204) return undefined as T;
  const text = await res.text();
  return (text ? JSON.parse(text) : undefined) as T;
}

export async function login(
  username: string,
  password: string,
): Promise<SessionUser> {
  // 401 aqui é "credenciais inválidas", não sessão expirada: sem redirecionar.
  const data = await request<{ user: SessionUser }>("/auth/login", {
    method: "POST",
    body: { username, password },
    redirectOnUnauthorized: false,
  });
  return data.user;
}

export async function logout(): Promise<void> {
  await request<void>("/auth/logout", { method: "POST" });
}

export async function getMe(
  options: { redirectOnUnauthorized?: boolean } = {},
): Promise<Me> {
  return request<Me>("/api/v1/me", options);
}

export async function changePassword(
  currentPassword: string,
  newPassword: string,
): Promise<void> {
  await request<void>("/api/v1/me/password", {
    method: "POST",
    body: { currentPassword, newPassword },
  });
}
