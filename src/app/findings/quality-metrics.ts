/**
 * Métricas de qualidade (KAN-90, RF-FND-05): taxa de falso positivo por job
 * e por skill, a partir do status já gravado em `findings`. Módulo puro —
 * quem lê do banco (findings.repository.ts, outra camada) monta a lista de
 * entrada.
 *
 * Fora deste módulo, por falta da tabela que sustentaria a métrica (não
 * fabricada aqui):
 * - Taxa de Fix que passa na reverificação (RF-IA-17): depende de
 *   `patches`/verificação pós-correção (RF-PRQ-02, E12 publisher), que
 *   ainda não existe neste repositório.
 * - Taxa de PR aprovado no gate 3 (RF-PRQ-01): depende de uma tabela de
 *   aprovação por gate (`approvals` na seção 7 da spec), também ainda não
 *   criada — hoje só a trilha de auditoria registra ações isoladas, não um
 *   estado de aprovação consultável por gate.
 * Quando essas tabelas existirem, a mesma forma de agregação daqui (contar
 * por status/resultado) se aplica a elas.
 */

export interface FindingStatusRow {
  status: string;
  skill_id: string | null;
}

export interface QualityCounts {
  total: number;
  falsePositives: number;
  riskAccepted: number;
  falsePositiveRate: number;
}

const DISMISSED_WITHOUT_FIX = new Set(["false_positive", "risk_accepted"]);

function countStatuses(rows: readonly { status: string }[]): QualityCounts {
  const total = rows.length;
  const falsePositives = rows.filter(
    (r) => r.status === "false_positive",
  ).length;
  const riskAccepted = rows.filter((r) => r.status === "risk_accepted").length;
  const closed = rows.filter(
    (r) => r.status !== "open" || DISMISSED_WITHOUT_FIX.has(r.status),
  ).length;
  return {
    total,
    falsePositives,
    riskAccepted,
    // Denominador é o que já teve uma decisão (não "open" indefinidamente);
    // um finding ainda aberto não é nem confirmado nem falso positivo.
    falsePositiveRate: closed === 0 ? 0 : falsePositives / closed,
  };
}

/** Taxa de falso positivo geral, de uma lista de findings já com status decidido. */
export function falsePositiveRate(
  rows: readonly FindingStatusRow[],
): QualityCounts {
  return countStatuses(rows);
}

/** Mesma taxa, quebrada por skill — RF-IA-15: "série histórica... por skill". */
export function qualityBySkill(
  rows: readonly FindingStatusRow[],
): Record<string, QualityCounts> {
  const bySkill = new Map<string, FindingStatusRow[]>();
  for (const row of rows) {
    if (row.skill_id === null) continue;
    const list = bySkill.get(row.skill_id) ?? [];
    list.push(row);
    bySkill.set(row.skill_id, list);
  }
  const result: Record<string, QualityCounts> = {};
  for (const [skillId, list] of bySkill) {
    result[skillId] = countStatuses(list);
  }
  return result;
}
