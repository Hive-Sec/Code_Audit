/**
 * Detecção de stack e seleção de skill para o botão Revisar (RF-IA-13, D-06,
 * seção 9.7): o worker decide a stack pelos manifestos na raiz do
 * repositório e escolhe a lista fechada de skills ANTES do agente rodar. O
 * agente nunca escolhe skill, e nada vindo do conteúdo do repositório entra
 * nessa decisão além do nome dos arquivos de manifesto — ler o conteúdo
 * deles não participa desta escolha.
 *
 * `hive-review` (método), cada `hive-control-*` (incluindo o controle de
 * pipeline) e cada `hive-vuln-*` entram sempre — são camadas de controle
 * técnico e vulnerabilidade, não dependem de linguagem (skills/README.md). A skill de
 * linguagem (`hive-lang-*`) entra só se a stack foi detectada e está na
 * lista coberta na F1 (D-06: só JavaScript/TypeScript e Python).
 *
 * Fica fora daqui: o modo Fix (botão separado, `hive-fix` ainda não
 * escrita) — este módulo cobre só o fluxo do botão Revisar (KAN-63).
 */

export type Stack = "javascript-typescript" | "python";

const MANIFEST_BY_STACK: Readonly<Record<Stack, readonly string[]>> = {
  "javascript-typescript": ["package.json", "tsconfig.json", "deno.json"],
  python: ["requirements.txt", "pyproject.toml", "Pipfile", "setup.py"],
};

// Nome exato do diretório em skills/ (frontmatter `name` de cada SKILL.md).
const LANG_SKILL_DIR: Readonly<Record<Stack, string>> = {
  "javascript-typescript": "hive-lang-js-ts",
  python: "hive-lang-python",
};

/** Mesma lista sempre, scan ou não: hive-review (ordem importa, vem primeiro). */
const METHOD_SKILL = "hive-review";

/** Camada de controle técnico (skills/README.md, KAN-60). Lista fechada. */
const CONTROL_SKILLS = [
  "hive-control-security-pipeline",
  "hive-control-authentication",
  "hive-control-authorization",
  "hive-control-input-validation",
] as const;

/** Camada de vulnerabilidade (skills/README.md, D-22/KAN-58). Lista fechada. */
const VULN_SKILLS = [
  "hive-vuln-xss",
  "hive-vuln-sqli",
  "hive-vuln-command-injection",
  "hive-vuln-path-traversal",
  "hive-vuln-ssrf",
  "hive-vuln-deserialization",
  "hive-vuln-csrf",
  "hive-vuln-business-logic",
  "hive-vuln-backdoors",
] as const;

/** Detecta a stack só pela presença do nome do manifesto na raiz listada. */
export function detectStacks(rootFileNames: readonly string[]): Stack[] {
  const names = new Set(rootFileNames);
  const detected: Stack[] = [];
  for (const stack of Object.keys(MANIFEST_BY_STACK) as Stack[]) {
    if (MANIFEST_BY_STACK[stack].some((manifest) => names.has(manifest))) {
      detected.push(stack);
    }
  }
  return detected;
}

export const SKILLS_ROOT = "skills";

export interface SkillSelection {
  /** Caminhos explícitos, na ordem em que o Pi deve carregar (--skill repetido). */
  skillPaths: string[];
  detectedStacks: Stack[];
}

/**
 * Lista fechada de skills do job de varredura (botão Revisar). Determinístico:
 * a mesma lista de arquivos de raiz sempre produz a mesma seleção.
 */
export function selectSkills(
  rootFileNames: readonly string[],
  skillsRoot: string = SKILLS_ROOT,
): SkillSelection {
  // Caminho passado como argumento de CLI ao Pi: sempre "/", nunca o
  // separador do host, para não depender de rodar em Windows ou Linux
  // (produção é sempre Linux, mas o teste não precisa ser host-frágil).
  const root = skillsRoot.replace(/\/+$/, "");
  const path = (name: string) => `${root}/${name}`;
  const detectedStacks = detectStacks(rootFileNames);

  const skillPaths = [
    path(METHOD_SKILL),
    ...CONTROL_SKILLS.map(path),
    ...VULN_SKILLS.map(path),
    ...detectedStacks.map((stack) => path(LANG_SKILL_DIR[stack])),
  ];
  return { skillPaths, detectedStacks };
}
