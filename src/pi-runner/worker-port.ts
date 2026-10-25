/**
 * WorkerPort real, dentro do sandbox (KAN-64, M-21): scanners, motor Pi e
 * normalizador compartilham o mesmo sandbox (spec §3.2), então a extensão
 * chama as mesmas funções que o worker chamaria fora dela — sem IPC, sem
 * socket. `scan_run` executa o binário fixo do scanner (KAN-31/32) e grava
 * o resultado; `scan_results` só lê o que já foi gravado, paginado.
 */
import { readFileSync, writeFileSync } from "node:fs";
import type { WorkerPort } from "../hive-scanners/handlers";
import { type GitleaksRuntime, runGitleaks } from "../scanners/gitleaks";
import { maskEvidence } from "../scanners/mask";
import { type OsvRuntime, runOsv } from "../scanners/osv";
import { type TrivyRuntime, runTrivy } from "../scanners/trivy";

export interface ScannerRuntimes {
  gitleaks: GitleaksRuntime;
  trivy: TrivyRuntime;
  osv: OsvRuntime;
}

type ScannerTool = "gitleaks" | "trivy" | "osv";
type ScanResultsFile = Record<ScannerTool, unknown[]>;

const isScannerTool = (tool: string): tool is ScannerTool =>
  tool === "gitleaks" || tool === "trivy" || tool === "osv";

// Teto de engenharia de partida, sem medida ainda (como DEFAULT_LIMITS em
// pi-runner/admission.ts) — quantos itens o scan_results devolve por página.
const PAGE_SIZE = 50;

function readScanResults(path: string): ScanResultsFile {
  try {
    const raw = JSON.parse(readFileSync(path, "utf8")) as Record<
      string,
      unknown
    >;
    return {
      gitleaks: Array.isArray(raw.gitleaks) ? raw.gitleaks : [],
      trivy: Array.isArray(raw.trivy) ? raw.trivy : [],
      osv: Array.isArray(raw.osv) ? raw.osv : [],
    };
  } catch {
    // Primeira chamada: o arquivo ainda não existe. Lista vazia, não erro —
    // o estágio SCAN automático pode não ter achado nada, ou o agente está
    // pedindo um scan_run antes de qualquer leitura.
    return { gitleaks: [], trivy: [], osv: [] };
  }
}

/** Porta local real: as mesmas funções de scanners/normalizer, sem rede nem shell extra. */
export function createLocalWorkerPort(deps: {
  treeRoot: string;
  scanResultsPath: string;
  scannerRuntimes: ScannerRuntimes;
}): WorkerPort {
  const { treeRoot, scanResultsPath, scannerRuntimes } = deps;

  return {
    async runScanner(tool, _profile) {
      // ponytail: "profile" (default/quick) ainda não varia a linha de
      // comando de nenhum scanner — todo profile roda a mesma flag fixa
      // hoje; diferenciar fica para quando houver decisão de produto.
      if (!isScannerTool(tool))
        throw new Error(`unknown scanner tool: ${tool}`);
      const results = readScanResults(scanResultsPath);
      if (tool === "gitleaks") {
        results.gitleaks = await runGitleaks(
          treeRoot,
          scannerRuntimes.gitleaks,
        );
      } else if (tool === "trivy") {
        results.trivy = await runTrivy(treeRoot, scannerRuntimes.trivy);
      } else {
        results.osv = await runOsv(treeRoot, scannerRuntimes.osv);
      }
      writeFileSync(scanResultsPath, JSON.stringify(results), { mode: 0o600 });
      return { summary: `${tool}: ${results[tool].length} finding(s)` };
    },

    async readResults(tool, page) {
      if (!isScannerTool(tool))
        throw new Error(`unknown scanner tool: ${tool}`);
      const items = readScanResults(scanResultsPath)[tool];
      const totalPages = Math.max(1, Math.ceil(items.length / PAGE_SIZE));
      const start = (page - 1) * PAGE_SIZE;
      return { page, totalPages, items: items.slice(start, start + PAGE_SIZE) };
    },

    maskEvidence: (text: string) => maskEvidence(text),

    progress() {
      // Já aparece como evento de chamada de ferramenta no stream do Pi
      // (runPi consome via onEvent) — nada a fazer aqui (KAN-64, tabela do
      // ticket: "job_progress/job_finish chegam ao worker pelo stream").
    },

    finish() {
      // idem.
    },
  };
}
