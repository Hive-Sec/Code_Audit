/**
 * Entrada da extensão (KAN-64): o arquivo que o `-e` do Pi carrega
 * (launch.ts, `job.extensionEntry`). Lê `HIVE_JOB_CONFIG` (KAN-29) e compõe
 * `guard` + `hive-scanners` com um `WorkerPort` real, dentro do mesmo
 * sandbox dos scanners (spec §3.2, M-21) — sem socket, sem IPC.
 *
 * Falha fechada: a leitura e a validação do config rodam na avaliação do
 * módulo, antes da função default existir. Se `HIVE_JOB_CONFIG` faltar ou o
 * conteúdo for inválido, este módulo lança antes de exportar nada — o
 * carregador de extensão do Pi (jiti) devolve isso como erro de carga, e o
 * Pi não chega a rodar o agente.
 */
import { appendFileSync } from "node:fs";
import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import { createHiveScanners } from "../hive-scanners/extension";
import { createGuard } from "../hive-scanners/guard";
import { createHandlers } from "../hive-scanners/handlers";
import { FindingStore } from "../hive-scanners/store";
import { loadJobConfig } from "./job-config";
import { createLocalWorkerPort } from "./worker-port";

const configPath = process.env.HIVE_JOB_CONFIG;
if (!configPath) {
  throw new Error("HIVE_JOB_CONFIG is required to start the HIVE extension");
}
const config = loadJobConfig(configPath);

const systemEnv: Record<string, string> = {
  PATH: process.env.PATH ?? "",
  SystemRoot: process.env.SystemRoot ?? "",
  TEMP: process.env.TEMP ?? "",
  TMP: process.env.TMP ?? "",
};
// ponytail: diretório de trabalho e caminho do binário de cada scanner vêm
// do ambiente do sandbox (imagem do worker), não do config do job — o
// config é por job, o binário é por máquina, mesma separação de
// PiRuntime/PiJob em pi-runner/launch.ts.
const scannerWorkDir = process.env.TEMP ?? process.env.TMPDIR ?? "/tmp";
const scannerBin = (name: string, envVar: string) =>
  process.env[envVar] ?? name;

const scope = { root: config.treeRoot, include: config.include };
const store = new FindingStore(config.bufferPath, {
  maxRecords: 500,
  maxBytes: 5 * 1024 * 1024,
});

const worker = createLocalWorkerPort({
  treeRoot: config.treeRoot,
  scanResultsPath: config.scanResultsPath,
  scannerRuntimes: {
    gitleaks: {
      bin: scannerBin("gitleaks", "HIVE_GITLEAKS_BIN"),
      workDir: scannerWorkDir,
      systemEnv,
      timeoutMs: 120_000,
    },
    trivy: {
      bin: scannerBin("trivy", "HIVE_TRIVY_BIN"),
      cacheDir: process.env.HIVE_TRIVY_CACHE_DIR ?? scannerWorkDir,
      workDir: scannerWorkDir,
      systemEnv,
      timeoutMs: 120_000,
    },
    osv: {
      bin: scannerBin("osv-scanner", "HIVE_OSV_BIN"),
      cacheHome:
        process.env.HIVE_OSV_CACHE_HOME ?? process.env.LOCALAPPDATA ?? "",
      workDir: scannerWorkDir,
      systemEnv,
      timeoutMs: 120_000,
    },
  },
});

const handlers = createHandlers({
  worker,
  store,
  scope,
  limits: config.limits,
});

const guard = createGuard({
  mode: config.mode,
  scope,
  editTarget: config.editTarget ?? undefined,
  audit: (entry) => {
    appendFileSync(config.auditPath, `${JSON.stringify(entry)}\n`, {
      mode: 0o600,
    });
  },
});

const scanners = createHiveScanners(handlers);

export default function extension(pi: ExtensionAPI): void {
  guard(pi);
  scanners(pi);
}
