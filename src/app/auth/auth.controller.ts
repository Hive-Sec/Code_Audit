/**
 * Rotas da autenticação local (KAN-75). O corpo é validado à mão (`unknown`
 * → campos esperados) para o erro sair no formato `{ error: { code, message } }`
 * e nunca ecoar o valor recebido.
 */
import {
  Body,
  Controller,
  Get,
  HttpCode,
  HttpStatus,
  Inject,
  Param,
  Patch,
  Post,
  Req,
  Res,
  UseFilters,
  UseGuards,
} from "@nestjs/common";
import type { Request, Response } from "express";
import { type AppConfig, CONFIG } from "../config/config";
import { ApiError, ApiErrorFilter, invalidRequest } from "./api-error";
import {
  AdminGuard,
  type AuthRequest,
  CsrfGuard,
  SessionGuard,
} from "./guards";
import {
  type AuthUser,
  LocalAuthService,
  type Role,
  SESSION_TTL_MS,
  normalizeIp,
} from "./local-auth.service";
import { MAX_PASSWORD_LENGTH } from "./password";
import {
  SESSION_COOKIE_NAME,
  buildCsrfCookie,
  buildExpiredCsrfCookie,
  buildExpiredSessionCookie,
  buildSessionCookie,
  issueCsrfToken,
  parseCookieHeader,
} from "./session";

type Fields = Record<string, unknown>;

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Aceita só objeto JSON com as chaves listadas; qualquer outra é 400. */
function readObject(body: unknown, allowed: readonly string[]): Fields {
  if (typeof body !== "object" || body === null || Array.isArray(body)) {
    throw invalidRequest();
  }
  for (const key of Object.keys(body)) {
    if (!allowed.includes(key)) throw invalidRequest("unexpected field");
  }
  return body as Fields;
}

function str(fields: Fields, key: string, max: number): string {
  const v = fields[key];
  if (typeof v !== "string" || v.length === 0 || v.length > max) {
    throw invalidRequest(`${key} must be a non-empty string`);
  }
  return v;
}

function role(v: unknown): Role {
  if (v !== "admin" && v !== "member") {
    throw invalidRequest("role must be 'admin' or 'member'");
  }
  return v;
}

const currentUser = (req: AuthRequest): AuthUser => {
  if (!req.auth) {
    throw new ApiError(
      HttpStatus.UNAUTHORIZED,
      "unauthenticated",
      "authentication required",
    );
  }
  return req.auth;
};

// Corte grosso em unidades UTF-16 (um caractere pode ocupar duas); o limite
// exato em caracteres é da política de senha.
const PASSWORD_MAX = MAX_PASSWORD_LENGTH * 2;

@Controller("auth")
@UseFilters(ApiErrorFilter)
export class AuthController {
  constructor(
    @Inject(LocalAuthService) private readonly auth: LocalAuthService,
    @Inject(CONFIG) private readonly config: AppConfig,
  ) {}

  @Post("login")
  @HttpCode(200)
  async login(
    @Body() body: unknown,
    @Req() req: Request,
    @Res({ passthrough: true }) res: Response,
  ) {
    const fields = readObject(body, ["username", "password"]);
    const username = str(fields, "username", 256);
    const password = str(fields, "password", PASSWORD_MAX);
    const outcome = await this.auth.login(username, password, {
      ip: normalizeIp(req.ip ?? req.socket.remoteAddress),
      userAgent: req.headers["user-agent"]?.slice(0, 512) ?? null,
    });
    if (outcome.kind === "throttled") {
      throw new ApiError(
        HttpStatus.TOO_MANY_REQUESTS,
        "too_many_attempts",
        "too many failed login attempts, try again later",
      );
    }
    if (outcome.kind === "invalid") {
      // Mesma resposta para usuário inexistente, senha errada e desativado.
      throw new ApiError(
        HttpStatus.UNAUTHORIZED,
        "invalid_credentials",
        "invalid username or password",
      );
    }
    const secure = this.config.cookieSecure;
    res.setHeader("Set-Cookie", [
      buildSessionCookie(outcome.token, { maxAgeMs: SESSION_TTL_MS, secure }),
      buildCsrfCookie(issueCsrfToken(), { secure }),
    ]);
    return { user: outcome.user };
  }

  @Post("logout")
  @HttpCode(204)
  @UseGuards(CsrfGuard)
  async logout(@Req() req: Request, @Res({ passthrough: true }) res: Response) {
    await this.auth.logout(
      parseCookieHeader(req.headers.cookie).get(SESSION_COOKIE_NAME),
    );
    const secure = this.config.cookieSecure;
    res.setHeader("Set-Cookie", [
      buildExpiredSessionCookie({ secure }),
      buildExpiredCsrfCookie({ secure }),
    ]);
  }
}

@Controller("api/v1/me")
@UseFilters(ApiErrorFilter)
@UseGuards(SessionGuard)
export class MeController {
  constructor(
    @Inject(LocalAuthService) private readonly auth: LocalAuthService,
  ) {}

  @Get()
  me(@Req() req: AuthRequest) {
    return this.auth.me(currentUser(req));
  }

  @Post("password")
  @HttpCode(204)
  async changePassword(@Body() body: unknown, @Req() req: AuthRequest) {
    const fields = readObject(body, ["currentPassword", "newPassword"]);
    await this.auth.changePassword(
      currentUser(req),
      req.sessionToken as string,
      str(fields, "currentPassword", PASSWORD_MAX),
      str(fields, "newPassword", PASSWORD_MAX),
    );
  }
}

@Controller("api/v1/users")
@UseFilters(ApiErrorFilter)
@UseGuards(SessionGuard, AdminGuard)
export class UsersController {
  constructor(
    @Inject(LocalAuthService) private readonly auth: LocalAuthService,
  ) {}

  @Get()
  async list() {
    return { users: await this.auth.listUsers() };
  }

  @Post()
  @HttpCode(201)
  async create(@Body() body: unknown, @Req() req: AuthRequest) {
    const fields = readObject(body, ["username", "role", "temporaryPassword"]);
    const user = await this.auth.createUser(currentUser(req), {
      username: str(fields, "username", 256),
      role: role(fields.role),
      temporaryPassword: str(fields, "temporaryPassword", PASSWORD_MAX),
    });
    return { user };
  }

  @Patch(":id")
  async update(
    @Param("id") id: string,
    @Body() body: unknown,
    @Req() req: AuthRequest,
  ) {
    const fields = readObject(body, ["role", "disabled", "temporaryPassword"]);
    const patch: {
      role?: Role;
      disabled?: boolean;
      temporaryPassword?: string;
    } = {};
    if (fields.role !== undefined) patch.role = role(fields.role);
    if (fields.disabled !== undefined) {
      if (typeof fields.disabled !== "boolean") {
        throw invalidRequest("disabled must be a boolean");
      }
      patch.disabled = fields.disabled;
    }
    if (fields.temporaryPassword !== undefined) {
      patch.temporaryPassword = str(fields, "temporaryPassword", PASSWORD_MAX);
    }
    if (Object.keys(patch).length === 0) {
      throw invalidRequest("nothing to update");
    }
    if (!UUID.test(id)) {
      throw new ApiError(HttpStatus.NOT_FOUND, "not_found", "user not found");
    }
    const user = await this.auth.updateUser(currentUser(req), id, patch);
    return { user };
  }
}
