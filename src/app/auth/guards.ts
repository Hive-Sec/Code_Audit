/**
 * Guards das rotas autenticadas (KAN-75). Ordem dentro do SessionGuard:
 * primeiro a sessão (401), depois o CSRF das mutações (403); o AdminGuard
 * roda depois e só olha o papel já carregado.
 */
import {
  type CanActivate,
  type ExecutionContext,
  HttpStatus,
  Inject,
  Injectable,
} from "@nestjs/common";
import type { Request } from "express";
import { ApiError } from "./api-error";
import { type AuthUser, LocalAuthService } from "./local-auth.service";
import {
  CSRF_COOKIE_NAME,
  CSRF_HEADER_NAME,
  SESSION_COOKIE_NAME,
  csrfTokensMatch,
  parseCookieHeader,
} from "./session";

export interface AuthRequest extends Request {
  auth?: AuthUser;
  sessionToken?: string;
}

const SAFE_METHODS = new Set(["GET", "HEAD", "OPTIONS"]);

/** Double submit: o header precisa repetir o cookie `hive_csrf`. */
export function assertCsrf(req: Request): void {
  if (SAFE_METHODS.has(req.method.toUpperCase())) return;
  const cookie = parseCookieHeader(req.headers.cookie).get(CSRF_COOKIE_NAME);
  const raw = req.headers[CSRF_HEADER_NAME];
  const header = typeof raw === "string" ? raw : undefined;
  if (!csrfTokensMatch(cookie, header)) {
    throw new ApiError(
      HttpStatus.FORBIDDEN,
      "csrf_mismatch",
      "missing or invalid CSRF token",
    );
  }
}

@Injectable()
export class SessionGuard implements CanActivate {
  constructor(
    @Inject(LocalAuthService) private readonly auth: LocalAuthService,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const req = context.switchToHttp().getRequest<AuthRequest>();
    const token = parseCookieHeader(req.headers.cookie).get(
      SESSION_COOKIE_NAME,
    );
    const user = token ? await this.auth.authenticate(token) : null;
    if (!token || !user) {
      throw new ApiError(
        HttpStatus.UNAUTHORIZED,
        "unauthenticated",
        "authentication required",
      );
    }
    assertCsrf(req);
    req.auth = user;
    req.sessionToken = token;
    return true;
  }
}

/** Só CSRF, sem exigir sessão válida (logout de sessão já expirada). */
@Injectable()
export class CsrfGuard implements CanActivate {
  canActivate(context: ExecutionContext): boolean {
    assertCsrf(context.switchToHttp().getRequest<Request>());
    return true;
  }
}

@Injectable()
export class AdminGuard implements CanActivate {
  canActivate(context: ExecutionContext): boolean {
    const req = context.switchToHttp().getRequest<AuthRequest>();
    if (req.auth?.role !== "admin") {
      throw new ApiError(
        HttpStatus.FORBIDDEN,
        "forbidden",
        "admin role required",
      );
    }
    return true;
  }
}
