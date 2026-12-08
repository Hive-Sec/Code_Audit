import { existsSync, lstatSync, mkdirSync, realpathSync, rmSync } from "node:fs";
import { isAbsolute, join } from "node:path";
import {
  type CleanupPurpose,
  type CleanupReceipt,
  buildReceipt,
  isUuid,
} from "../runtime/receipt";

// KAN-96 (RF-JOB-11, RN-31, T-12): diretório efêmero por job na VPS B e sua
// remoção com comprovante. Tudo o que o worker gravar para um job (clone,
// sandbox, saída dos scanners) deve nascer dentro de `jobWorkspacePath`, para
// que a limpeza — no fim do job ou numa exclusão pedida depois — saiba
// exatamente o que apagar e não toque em mais nada.
// ponytail: fetch.ts e sandbox.ts ainda recebem a base por parâmetro; passar
// `jobWorkspacePath(...)` como base deles é parte da integração do worker (KAN-95).

export class CleanupError extends Error {
  constructor(
    public readonly code:
      | "invalid_job_id"
      | "invalid_base"
      | "unsafe_path"
      | "purge_incomplete",
    message: string,
  ) {
    super(message);
    this.name = "CleanupError";
  }
}

const PREFIX = "job-";

function resolveBase(base: string): string {
  if (!isAbsolute(base)) {
    throw new CleanupError("invalid_base", "workspace base must be absolute");
  }
  if (!existsSync(base)) {
    throw new CleanupError("invalid_base", "workspace base does not exist");
  }
  return realpathSync(base);
}

/** Caminho do diretório do job. O id é validado: nada de `..` nem separador. */
export function jobWorkspacePath(base: string, jobId: string): string {
  if (!isUuid(jobId)) {
    throw new CleanupError("invalid_job_id", "job id must be a uuid");
  }
  return join(resolveBase(base), `${PREFIX}${jobId}`);
}

/** Cria o diretório do job (0700); repetir é seguro. */
export function createJobWorkspace(base: string, jobId: string): string {
  const dir = jobWorkspacePath(base, jobId);
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  return dir;
}

export interface PurgeRequest {
  base: string;
  jobId: string;
  runtimeId: string;
  purpose: CleanupPurpose;
  now?: () => Date;
}

/**
 * Remove só o diretório do job e devolve o comprovante. Idempotente: se o
 * diretório já não existe, o comprovante sai com `purgedCount = 0`. Qualquer
 * situação inesperada lança `CleanupError` — o chamador reporta a falha, nunca
 * um comprovante (falha fechada).
 */
export function purgeJobWorkspace(req: PurgeRequest): CleanupReceipt {
  if (req.runtimeId.length === 0) {
    throw new CleanupError("invalid_base", "runtime id is required");
  }
  const dir = jobWorkspacePath(req.base, req.jobId);

  let purgedCount = 0;
  let stat: ReturnType<typeof lstatSync> | undefined;
  try {
    stat = lstatSync(dir);
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code !== "ENOENT") throw err;
  }

  if (stat) {
    // Link simbólico no lugar do diretório não é algo que o worker cria:
    // recusa em vez de decidir o que apagar.
    if (stat.isSymbolicLink() || !stat.isDirectory()) {
      throw new CleanupError(
        "unsafe_path",
        "job workspace is not a plain directory",
      );
    }
    rmSync(dir, { recursive: true, force: true });
    purgedCount = 1;
  }

  if (existsSync(dir)) {
    throw new CleanupError(
      "purge_incomplete",
      "job workspace still exists after purge",
    );
  }

  return buildReceipt({
    jobId: req.jobId,
    runtimeId: req.runtimeId,
    purpose: req.purpose,
    purgedAt: (req.now?.() ?? new Date()).toISOString(),
    purgedCount,
  });
}
