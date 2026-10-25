/**
 * Medição de precisão e cobertura por skill (T-23, RF-IA-13 a 17, P-03).
 * Módulo puro: compara achados esperados (vulnerabilidade plantada e
 * conhecida num repositório de teste) contra achados reais de uma varredura,
 * sem depender de rodar o Pi ou um modelo — quem roda a varredura e monta
 * `BenchmarkFinding[]` é quem chama isto (o harness de benchmark, ainda a
 * construir junto com o pool de skills do E17/M-26).
 */

export interface BenchmarkFinding {
  file: string;
  lineStart: number;
  lineEnd: number;
}

export interface ExpectedVulnerability extends BenchmarkFinding {
  vulnerabilityClass: string;
}

export interface BenchmarkResult {
  precision: number;
  recall: number;
  truePositives: number;
  falsePositives: number;
  falseNegatives: number;
}

function overlaps(a: BenchmarkFinding, b: BenchmarkFinding): boolean {
  return (
    a.file === b.file && a.lineStart <= b.lineEnd && b.lineStart <= a.lineEnd
  );
}

/**
 * Casa cada achado real com, no máximo, um esperado (por arquivo + faixa de
 * linha que se sobrepõe). Precisão e cobertura vêm desse casamento, não de
 * comparar texto de regra — ferramentas e o próprio modelo descrevem a mesma
 * vulnerabilidade com palavras diferentes.
 */
export function scoreFindings(
  expected: readonly ExpectedVulnerability[],
  actual: readonly BenchmarkFinding[],
): BenchmarkResult {
  const matched = new Set<number>();
  let truePositives = 0;
  for (const finding of actual) {
    const idx = expected.findIndex(
      (e, i) => !matched.has(i) && overlaps(e, finding),
    );
    if (idx >= 0) {
      matched.add(idx);
      truePositives += 1;
    }
  }
  const falsePositives = actual.length - truePositives;
  const falseNegatives = expected.length - matched.size;
  const precision =
    actual.length === 0
      ? expected.length === 0
        ? 1
        : 0
      : truePositives / actual.length;
  const recall = expected.length === 0 ? 1 : truePositives / expected.length;
  return { precision, recall, truePositives, falsePositives, falseNegatives };
}

export interface SkillThresholds {
  minPrecision: number;
  minRecall: number;
}

// P-03 (limiar de falso positivo) ainda não tem valor decidido — "medido em
// benchmark antes da F2" (docs/requisitos §11). Valor de partida de
// engenharia, não medida, mesmo padrão de DEFAULT_LIMITS em
// pi-runner/admission.ts; troque quando o benchmark real existir.
export const DEFAULT_SKILL_THRESHOLDS: SkillThresholds = {
  minPrecision: 0.8,
  minRecall: 0.8,
};

export class SkillBenchmarkFailed extends Error {
  constructor(
    public readonly skillId: string,
    public readonly result: BenchmarkResult,
  ) {
    super(
      `skill "${skillId}" failed its benchmark: precision=${result.precision.toFixed(2)} recall=${result.recall.toFixed(2)}`,
    );
    this.name = "SkillBenchmarkFailed";
  }
}

/** "Skill nova ou alterada não entra em produção sem passar" — o portão de T-23. */
export function assertSkillPassesBenchmark(
  skillId: string,
  result: BenchmarkResult,
  thresholds: SkillThresholds = DEFAULT_SKILL_THRESHOLDS,
): void {
  if (
    result.precision < thresholds.minPrecision ||
    result.recall < thresholds.minRecall
  ) {
    throw new SkillBenchmarkFailed(skillId, result);
  }
}

export interface FixVerification {
  /** O achado original ainda aparece depois do Fix — a correção não resolveu. */
  stillPresent: boolean;
  /** Achados que não existiam antes do Fix: regressão introduzida pelo patch. */
  introduced: BenchmarkFinding[];
}

/**
 * Compara a varredura antes e depois do Fix para o mesmo alvo. Não confere
 * "sem quebrar o comportamento" (isso pede rodar a suíte de teste do
 * repositório-alvo, capacidade que ainda não existe — ver nota no fim do
 * arquivo); só confere que o finding específico foi eliminado e lista
 * qualquer achado novo que o patch tenha introduzido.
 */
export function verifyFix(
  before: readonly BenchmarkFinding[],
  after: readonly BenchmarkFinding[],
  target: ExpectedVulnerability,
): FixVerification {
  return {
    stillPresent: after.some((f) => overlaps(f, target)),
    introduced: after.filter((f) => !before.some((b) => overlaps(b, f))),
  };
}

// ponytail: este módulo é só a aritmética do portão (T-23). O que falta, e
// não é deste ticket:
// 1. O pool de skills curado (E17/M-26) ainda não existe neste repositório
//    (sem diretório skills/, sem skill alguma) — não há skill real para
//    rodar este portão contra.
// 2. Os repositórios de teste por classe de vulnerabilidade, pareados
//    vulnerável/corrigido, ainda não foram curados.
// 3. "Sem quebrar o comportamento" pede rodar a suíte de teste do
//    repositório-alvo depois do Fix — não existe hoje um componente que
//    execute código de terceiro com segurança para isso (a varredura atual
//    é só leitura, RNF-15/RN-43); fica para quando esse componente existir.
// O doc da especificação já rotula T-23 como "F1, contínuo": um programa
// permanente, não uma entrega única.
