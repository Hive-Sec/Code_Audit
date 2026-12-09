// Entrada da extensão da HIVE carregada pelo Pi com `-e` (KAN-95). Roda DENTRO
// do processo do Pi: lê o arquivo de configuração do job (HIVE_JOB_CONFIG, sem
// segredo), liga a guarda e o `hive-scanners` a um WorkerPort que só lê os
// resultados que o worker já coletou no SCAN. Nenhum scanner roda aqui (M-21).
import { appendFileSync, readFileSync } from "node:fs";
import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import { createHiveScanners } from "../hive-scanners/extension";
import { type JobMode, createGuard } from "../hive-scanners/guard";
import { type WorkerPort, createHandlers } from "../hive-scanners/handlers";
import { FindingStore } from "../hive-scanners/store";
import { JobBudgetTracker } from "../runner/budget";
import { maskEvidence } from "../scanners/mask";

/** Arquivo do job lido pela extensão. Nunca contém chave nem token. */
export interface PiJobConfig {
  jobId: string;
  mode: JobMode;
  band: string;
  treeRoot: string;
  /** Resultados já normalizados e mascarados, por scanner. */
  resultsPath: string;
  /** JSONL de findings/injeções gravados pelo agente. */
  storePath: string;
  /** JSONL das decisões da guarda (sem conteúdo de arquivo). */
  auditPath: string;
  maxRecords: number;
  maxBytes: number;
}

export const RESULTS_PAGE_SIZE = 20;

/** WorkerPort sobre os resultados já coletados: paginação simples, sem nova execução. */
export function collectedResultsPort(
  results: Record<string, unknown[]>,
): WorkerPort {
  return {
    async runScanner() {
      // O SCAN do job já rodou com versão fixada; o agente lê o resultado.
      return { summary: "scanner results already collected; use scan_results" };
    },
    async readResults(tool, page) {
      const items = results[tool] ?? [];
      const totalPages = Math.max(
        1,
        Math.ceil(items.length / RESULTS_PAGE_SIZE),
      );
      const start = (page - 1) * RESULTS_PAGE_SIZE;
      return {
        page,
        totalPages,
        items: items.slice(start, start + RESULTS_PAGE_SIZE),
      };
    },
    maskEvidence,
    progress() {},
    finish() {},
  };
}

/** Monta guarda + ferramentas a partir da configuração do job. */
export function buildExtension(cfg: PiJobConfig) {
  const results = JSON.parse(readFileSync(cfg.resultsPath, "utf8")) as Record<
    string,
    unknown[]
  >;
  const scope = { root: cfg.treeRoot, include: [] };
  const store = new FindingStore(cfg.storePath, {
    maxRecords: cfg.maxRecords,
    maxBytes: cfg.maxBytes,
  });
  const handlers = createHandlers({
    worker: collectedResultsPort(results),
    store,
    scope,
  });
  const guard = createGuard({
    mode: cfg.mode,
    scope,
    audit: (entry) => {
      appendFileSync(cfg.auditPath, `${JSON.stringify(entry)}\n`, {
        mode: 0o600,
      });
    },
    budget: new JobBudgetTracker(cfg.jobId, cfg.band),
  });
  return { handlers, guard, scanners: createHiveScanners(handlers) };
}

export default function hiveExtension(pi: ExtensionAPI) {
  const path = process.env.HIVE_JOB_CONFIG;
  if (!path) throw new Error("HIVE_JOB_CONFIG is not set");
  const cfg = JSON.parse(readFileSync(path, "utf8")) as PiJobConfig;
  const { guard, scanners } = buildExtension(cfg);
  guard(pi);
  scanners(pi);
}
