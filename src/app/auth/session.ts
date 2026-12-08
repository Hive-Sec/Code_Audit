/**
 * Sessão opaca do operador da consultoria (RF-AUT, KAN-42): primitivas puras
 * de token, cookie e CSRF, sem depender do banco — a persistência e a
 * trilha de auditoria ficam em session.repository.ts.
 *
 * O token em claro só existe no cookie do navegador; o que fica no banco é
 * o hash (sha256), o mesmo padrão de "nunca guardar o segredo em claro"
 * usado no token de leitura do FETCH (src/runner/fetch.ts).
 */
import { createHash, randomBytes, timingSafeEqual } from "node:crypto";

export const SESSION_COOKIE_NAME = "hive_session";
export const CSRF_COOKIE_NAME = "hive_csrf";
export const CSRF_HEADER_NAME = "x-hive-csrf";

const TOKEN_BYTES = 32;

export interface OpaqueToken {
  /** Vai no cookie; nunca é persistido. */
  token: string;
  /** Vai no banco; nunca o contrário. */
  tokenHash: string;
}

/** Gera um token opaco de sessão e o hash que será persistido. */
export function issueOpaqueToken(): OpaqueToken {
  const token = randomBytes(TOKEN_BYTES).toString("hex");
  return { token, tokenHash: hashToken(token) };
}

export function hashToken(token: string): string {
  return createHash("sha256").update(token, "utf8").digest("hex");
}

export interface SessionRecord {
  expiresAt: Date;
  revokedAt: Date | null;
}

/** Sessão válida: não revogada e ainda dentro da validade. */
export function isSessionActive(
  session: SessionRecord,
  now: Date = new Date(),
): boolean {
  return (
    session.revokedAt === null && session.expiresAt.getTime() > now.getTime()
  );
}

export interface SessionCookieOptions {
  maxAgeMs: number;
  /** Desligado só em teste local sem TLS; produção é sempre `true`. */
  secure?: boolean;
}

/**
 * `Set-Cookie` da sessão: `HttpOnly` (sem acesso via JS, mitiga XSS que rouba
 * o token) e `SameSite=Strict` (o navegador não envia o cookie em navegação
 * ou requisição vinda de outro site, a primeira camada contra CSRF).
 */
export function buildSessionCookie(
  token: string,
  opts: SessionCookieOptions,
): string {
  const secure = opts.secure ?? true;
  const maxAgeSec = Math.max(0, Math.floor(opts.maxAgeMs / 1000));
  const attrs = [
    `${SESSION_COOKIE_NAME}=${token}`,
    "Path=/",
    "HttpOnly",
    "SameSite=Strict",
    `Max-Age=${maxAgeSec}`,
  ];
  if (secure) attrs.push("Secure");
  return attrs.join("; ");
}

/** Cookie de logout: mesmo nome e atributos, `Max-Age=0` apaga no navegador. */
export function buildExpiredSessionCookie(
  opts: { secure?: boolean } = {},
): string {
  return buildSessionCookie("", { maxAgeMs: 0, secure: opts.secure });
}

/**
 * Token de CSRF por "double submit": um valor vai num cookie legível por JS
 * (sem `HttpOnly`) e o console deve ecoá-lo no header `x-hive-csrf` em toda
 * chamada que muda estado. Um site de terceiro não lê o cookie (same-origin
 * policy), então não consegue montar o header — só o `SameSite=Strict` da
 * sessão já cobre a maioria dos casos, isto cobre também navegação legada
 * que ignora `SameSite`.
 */
export function issueCsrfToken(): string {
  return randomBytes(TOKEN_BYTES).toString("hex");
}

export function buildCsrfCookie(
  token: string,
  opts: { secure?: boolean } = {},
): string {
  const secure = opts.secure ?? true;
  const attrs = [`${CSRF_COOKIE_NAME}=${token}`, "Path=/", "SameSite=Strict"];
  if (secure) attrs.push("Secure");
  return attrs.join("; ");
}

/** Logout: apaga o cookie de CSRF junto com o da sessão. */
export function buildExpiredCsrfCookie(
  opts: { secure?: boolean } = {},
): string {
  return `${buildCsrfCookie("", opts)}; Max-Age=0`;
}

/**
 * Lê o cabeçalho `Cookie` sem dependência nova (KAN-75). Só aceita nomes de
 * cookie válidos (RFC 6265 token) e, se o nome se repetir, fica a primeira
 * ocorrência — a mais específica no envio do navegador. Valores com `%` são
 * decodificados quando possível; inválidos ficam como vieram.
 */
export function parseCookieHeader(
  header: string | undefined,
): Map<string, string> {
  const out = new Map<string, string>();
  if (!header) return out;
  for (const part of header.split(";")) {
    const eq = part.indexOf("=");
    if (eq <= 0) continue;
    const name = part.slice(0, eq).trim();
    if (!/^[!#$%&'*+\-.^_`|~0-9A-Za-z]+$/.test(name) || out.has(name)) continue;
    let value = part.slice(eq + 1).trim();
    if (value.length >= 2 && value.startsWith('"') && value.endsWith('"')) {
      value = value.slice(1, -1);
    }
    if (value.includes("%")) {
      try {
        value = decodeURIComponent(value);
      } catch {
        // mantém o valor bruto: um token nosso nunca tem `%`
      }
    }
    out.set(name, value);
  }
  return out;
}

/** Compara em tempo constante: evita vazar o valor correto por timing. */
export function csrfTokensMatch(
  cookieToken: string | undefined,
  headerToken: string | undefined,
): boolean {
  if (!cookieToken || !headerToken) return false;
  const a = Buffer.from(cookieToken, "utf8");
  const b = Buffer.from(headerToken, "utf8");
  if (a.length !== b.length) return false;
  return timingSafeEqual(a, b);
}
