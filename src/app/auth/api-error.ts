/**
 * Formato de erro e cabeçalhos das rotas de autenticação local (KAN-75):
 * `{ "error": { "code": "...", "message": "..." } }`. As rotas antigas
 * (/health, /v1/jobs/validate, /webhooks/github) não usam isto.
 */
import {
  type ArgumentsHost,
  Catch,
  type ExceptionFilter,
  HttpException,
  HttpStatus,
} from "@nestjs/common";
import type { NextFunction, Request, Response } from "express";
import { logEvent } from "../observability/log";

export interface ApiErrorBody {
  error: { code: string; message: string };
}

export class ApiError extends HttpException {
  constructor(status: number, code: string, message: string) {
    super({ error: { code, message } } satisfies ApiErrorBody, status);
  }
}

export const invalidRequest = (message = "invalid request body") =>
  new ApiError(HttpStatus.BAD_REQUEST, "invalid_request", message);

const CODE_BY_STATUS: Record<number, string> = {
  400: "invalid_request",
  401: "unauthenticated",
  403: "forbidden",
  404: "not_found",
  409: "conflict",
  413: "payload_too_large",
  429: "too_many_attempts",
};

function isApiErrorBody(body: unknown): body is ApiErrorBody {
  const err = (body as { error?: unknown } | null)?.error as
    | { code?: unknown; message?: unknown }
    | undefined;
  return typeof err?.code === "string" && typeof err.message === "string";
}

/**
 * Converte qualquer exceção no formato padrão. Mensagens de exceções que não
 * são ApiError são trocadas por texto fixo: nada do corpo recebido (que pode
 * ter senha) volta na resposta.
 */
@Catch()
export class ApiErrorFilter implements ExceptionFilter {
  catch(exception: unknown, host: ArgumentsHost) {
    const res = host.switchToHttp().getResponse<Response>();
    if (exception instanceof HttpException) {
      const status = exception.getStatus();
      const body = exception.getResponse();
      if (isApiErrorBody(body)) {
        res.status(status).json(body);
        return;
      }
      const code = CODE_BY_STATUS[status] ?? "error";
      res
        .status(status)
        .json({ error: { code, message: code.replace(/_/g, " ") } });
      return;
    }
    logEvent("error", "auth route failed", {
      error_name: exception instanceof Error ? exception.name : "unknown",
    });
    res.status(HttpStatus.INTERNAL_SERVER_ERROR).json({
      error: { code: "internal_error", message: "internal error" },
    });
  }
}

/** Cabeçalhos de segurança das rotas novas, inclusive nas respostas de erro. */
export function securityHeaders(
  _req: Request,
  res: Response,
  next: NextFunction,
) {
  res.setHeader("X-Content-Type-Options", "nosniff");
  res.setHeader("Referrer-Policy", "same-origin");
  res.setHeader("Cache-Control", "no-store");
  next();
}
