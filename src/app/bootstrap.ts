import "reflect-metadata";
import { existsSync } from "node:fs";
import { extname, join, resolve } from "node:path";
import { ValidationPipe } from "@nestjs/common";
import { NestFactory } from "@nestjs/core";
import type { NestExpressApplication } from "@nestjs/platform-express";
import type { NextFunction, Request, Response } from "express";
import { AppModule } from "./app.module";
import type { AppConfig } from "./config/config";

export async function createApp(
  config: AppConfig,
  // Diretório do build do console; null desliga (padrão: HIVE_CONSOLE_DIST
  // ou apps/console/dist, só se existir).
  consoleDist: string | null = defaultConsoleDist(),
): Promise<NestExpressApplication> {
  const app = await NestFactory.create<NestExpressApplication>(
    AppModule.forRoot(config),
    // rawBody guarda os bytes originais ao lado do JSON já interpretado (webhooks).
    { rawBody: true, logger: ["error", "warn"] },
  );
  app.useGlobalPipes(
    new ValidationPipe({
      whitelist: true,
      forbidNonWhitelisted: true,
      transform: true,
    }),
  );
  app.enableShutdownHooks();
  serveConsole(app, consoleDist);
  return app;
}

// Prefixos da API: nunca respondidos pelo console, mesmo sem rota casada
// (um 404 da API continua sendo 404 em JSON, não o index.html).
const API_PREFIXES = ["/api", "/auth", "/health", "/v1", "/webhooks"];

export function isApiPath(path: string): boolean {
  return API_PREFIXES.some((p) => path === p || path.startsWith(`${p}/`));
}

export function defaultConsoleDist(
  env: Record<string, string | undefined> = process.env,
): string {
  return resolve(
    env.HIVE_CONSOLE_DIST ?? join(import.meta.dir, "../../apps/console/dist"),
  );
}

/**
 * Mesma origem (docs/console-spec.md §5): serve o build do console em `/` e
 * devolve o index.html para rotas do roteador do cliente (recarregar
 * /jobs/123/findings funciona). Sem o diretório, não registra nada.
 */
function serveConsole(app: NestExpressApplication, dist: string | null): void {
  if (!dist || !existsSync(join(dist, "index.html"))) return;

  app.use((req: Request, res: Response, next: NextFunction) => {
    if (
      (req.method !== "GET" && req.method !== "HEAD") ||
      isApiPath(req.path)
    ) {
      return next();
    }
    // sendFile com `root` recusa `..` e caminho fora do diretório.
    res.sendFile(req.path, { root: dist, dotfiles: "deny" }, (err) => {
      if (!err) return;
      // Arquivo com extensão que não existe (ex.: /assets/x.js) é 404 de
      // verdade; o resto é rota do cliente e recebe o index.html.
      if (res.headersSent || extname(req.path) !== "") return next();
      res.setHeader("cache-control", "no-cache");
      res.sendFile("index.html", { root: dist }, (e) => e && next(e));
    });
  });
}
