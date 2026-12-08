/**
 * T-06 (obrigatório): segredo plantado é detectado, com arquivo e linha
 * corretos, e a evidência sai mascarada.
 *
 * Usa o mesmo `runGitleaks` do job — as flags não são reescritas aqui, senão o
 * check passaria a medir uma configuração que não é a de produção.
 *
 * Uso: bun scripts/check-gitleaks.ts [--keep]
 * Código de saída: 0 ok, 1 falha, 2 sem o binário fixado.
 */
import {
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { GITLEAKS_VERSION, runGitleaks } from "../src/scanners/gitleaks";
import { maskEvidence } from "../src/scanners/mask";

/**
 * Valor sintético, formato do gitleaks, sem valor real. Montado por
 * concatenação para que o código-fonte não contenha o token inteiro no formato
 * real (evita alerta de secret scanning no repositório público — KAN-109).
 */
const AWS = ["AK", "IA", "ABCDEFGH", "IJKLMNOP"].join("");
const PLANTED_FILE = "src/config.py";
const PLANTED_LINE = 3;

const base = mkdtempSync(join(tmpdir(), "hive-check-gitleaks-"));
const tree = join(base, "tree");
const work = join(base, "work");
mkdirSync(join(tree, "src"), { recursive: true });
mkdirSync(work);

const failures: string[] = [];
const check = (ok: boolean, message: string) => {
  console.log(`${ok ? "ok  " : "FAIL"}  ${message}`);
  if (!ok) failures.push(message);
};

try {
  writeFileSync(
    join(tree, PLANTED_FILE),
    `# arquivo de configuracao de teste\nHOST = "127.0.0.1"\nAWS_ACCESS_KEY_ID = "${AWS}"\n`,
  );
  writeFileSync(join(tree, "README.md"), "nada de segredo aqui\n");

  let findings: Awaited<ReturnType<typeof runGitleaks>>;
  try {
    findings = await runGitleaks(tree, {
      bin: Bun.which("gitleaks") ?? "gitleaks",
      workDir: work,
      systemEnv: process.env as Record<string, string>,
      timeoutMs: 120_000,
      maxTargetMegabytes: 5,
    });
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    console.error(`\nsem o gitleaks ${GITLEAKS_VERSION} fixado: ${msg}`);
    console.error("instale a versão fixada (ver src/scanners/gitleaks.ts)");
    process.exit(2);
  }

  check(findings.length > 0, "o segredo plantado é detectado");
  const hit = findings.find((f) => f.file === PLANTED_FILE);
  check(hit !== undefined, `o achado aponta ${PLANTED_FILE}`);
  check(
    hit?.startLine === PLANTED_LINE,
    `o achado aponta a linha ${PLANTED_LINE}`,
  );
  check(hit?.ruleId === "aws-access-token", "a regra é aws-access-token");

  // A evidência nasce mascarada: nem o valor nem o trecho que o contém.
  const evidence = maskEvidence(
    `AWS_ACCESS_KEY_ID = "${AWS}" # ${hit?.ruleId} em ${hit?.file}:${hit?.startLine}`,
  );
  check(!evidence.includes(AWS), "a evidência não contém o valor");
  check(evidence.includes("AK***OP"), "a máscara preserva só início e fim");

  // Nenhum artefato produzido pelo job pode conter o valor (RNF-09).
  const produced = JSON.stringify({ findings, evidence });
  check(!produced.includes(AWS), "nenhum artefato do job devolve o valor");
  check(
    readFileSync(join(tree, PLANTED_FILE), "utf8").includes(AWS),
    "o valor só existe na árvore do cliente (descartada depois)",
  );
} finally {
  if (!process.argv.includes("--keep"))
    rmSync(base, { recursive: true, force: true });
}

if (failures.length > 0) {
  console.error(`\n${failures.length} verificação(ões) falharam`);
  process.exit(1);
}
console.log("\ncheck_gitleaks: ok");
