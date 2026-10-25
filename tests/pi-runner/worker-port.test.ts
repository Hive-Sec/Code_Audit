import { describe, expect, test } from "bun:test";
import { existsSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createLocalWorkerPort } from "../../src/pi-runner/worker-port";

// KAN-64: scan_run grava e scan_results relê, paginado, sem segundo
// processo nem IPC — a mesma função do pacote, chamada pela extensão.

const WINGET_GITLEAKS = join(
  process.env.LOCALAPPDATA ?? "",
  "Microsoft/WinGet/Packages/Gitleaks.Gitleaks_Microsoft.Winget.Source_8wekyb3d8bbwe/gitleaks.exe",
);
const GITLEAKS_BIN = existsSync(WINGET_GITLEAKS) ? WINGET_GITLEAKS : "gitleaks";

const systemEnv = {
  PATH: process.env.PATH ?? "",
  SystemRoot: process.env.SystemRoot ?? "",
};

describe("createLocalWorkerPort", () => {
  test("runScanner(gitleaks) finds a planted secret and persists it for readResults", async () => {
    const tree = mkdtempSync(join(tmpdir(), "hive-wp-tree-"));
    const work = mkdtempSync(join(tmpdir(), "hive-wp-work-"));
    try {
      writeFileSync(
        join(tree, "config.py"),
        'AWS_KEY = "AKIAABCDEFGHIJKLMNOP"\n',
      );
      const scanResultsPath = join(work, "scan-results.json");
      const port = createLocalWorkerPort({
        treeRoot: tree,
        scanResultsPath,
        scannerRuntimes: {
          gitleaks: {
            bin: GITLEAKS_BIN,
            workDir: work,
            systemEnv,
            timeoutMs: 60_000,
          },
          // trivy/osv não entram neste teste (precisam de base local); só a
          // forma do objeto precisa typar, nunca chamadas aqui.
          trivy: {
            bin: "trivy",
            cacheDir: work,
            workDir: work,
            systemEnv,
            timeoutMs: 1,
          },
          osv: {
            bin: "osv-scanner",
            cacheHome: work,
            workDir: work,
            systemEnv,
            timeoutMs: 1,
          },
        },
      });

      const summary = await port.runScanner("gitleaks", "default");
      expect(summary.summary).toContain("gitleaks:");
      expect(summary.summary).not.toBe("gitleaks: 0 finding(s)");

      const page1 = await port.readResults("gitleaks", 1);
      expect(page1.page).toBe(1);
      expect(page1.items.length).toBeGreaterThan(0);
      // Nenhum achado carrega o valor do segredo (gitleaks.ts já não grava
      // isso em GitleaksFinding; confirma que esta porta não reintroduz).
      expect(JSON.stringify(page1.items)).not.toContain("AKIAABCDEFGHIJKLMNOP");
    } finally {
      rmSync(tree, { recursive: true, force: true });
      rmSync(work, { recursive: true, force: true });
    }
  }, 60_000);

  test("readResults before any runScanner returns an empty, well-formed page", async () => {
    const work = mkdtempSync(join(tmpdir(), "hive-wp-empty-"));
    try {
      const port = createLocalWorkerPort({
        treeRoot: work,
        scanResultsPath: join(work, "scan-results.json"),
        scannerRuntimes: {
          gitleaks: { bin: "gitleaks", workDir: work, systemEnv, timeoutMs: 1 },
          trivy: {
            bin: "trivy",
            cacheDir: work,
            workDir: work,
            systemEnv,
            timeoutMs: 1,
          },
          osv: {
            bin: "osv-scanner",
            cacheHome: work,
            workDir: work,
            systemEnv,
            timeoutMs: 1,
          },
        },
      });
      const page = await port.readResults("trivy", 1);
      expect(page).toEqual({ page: 1, totalPages: 1, items: [] });
    } finally {
      rmSync(work, { recursive: true, force: true });
    }
  });

  test("maskEvidence delegates to scanners/mask.ts", async () => {
    const work = mkdtempSync(join(tmpdir(), "hive-wp-mask-"));
    try {
      const port = createLocalWorkerPort({
        treeRoot: work,
        scanResultsPath: join(work, "scan-results.json"),
        scannerRuntimes: {
          gitleaks: { bin: "gitleaks", workDir: work, systemEnv, timeoutMs: 1 },
          trivy: {
            bin: "trivy",
            cacheDir: work,
            workDir: work,
            systemEnv,
            timeoutMs: 1,
          },
          osv: {
            bin: "osv-scanner",
            cacheHome: work,
            workDir: work,
            systemEnv,
            timeoutMs: 1,
          },
        },
      });
      const masked = port.maskEvidence("AKIAABCDEFGHIJKLMNOP");
      expect(masked).not.toContain("AKIAABCDEFGHIJKLMNOP");
    } finally {
      rmSync(work, { recursive: true, force: true });
    }
  });
});
