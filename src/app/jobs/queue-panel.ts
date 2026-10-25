/**
 * Painel de fila do operador (RF-JOB-11, KAN-50): quantos jobs há em cada
 * estado, somados em todos os tenants, mais o estado atual do kill switch.
 *
 * A capacidade em tempo real da VPS B (memória livre, swap, PSI) ainda não
 * tem canal de relato persistido — `pi-runner/admission.ts` já registra essa
 * lacuna ("ainda sem consumidor", KAN-38): o worker manda isso no `Claim`
 * gRPC, que não está ligado. Por isso este módulo expõe só a fila; ligar a
 * capacidade aqui quando esse canal existir, em vez de inventar uma leitura
 * fictícia agora.
 */
import type { Kysely, Transaction } from "kysely";
import type { Database, TenantTx } from "../database/database";
import { type KillSwitchState, killSwitchState } from "./kill-switch";
import { JOB_STATUSES, type JobStatus } from "./state";

export type QueueCounts = Record<JobStatus, number>;

export interface QueuePanel {
  byStatus: QueueCounts;
  totalInFlight: number;
  killSwitch: KillSwitchState;
}

/** Estados em que o job ocupa uma vaga de execução (não é fila nem terminal). */
const IN_FLIGHT: readonly JobStatus[] = [
  "queued",
  "claimed",
  "fetching",
  "scanning",
  "analyzing",
  "awaiting_approval",
  "publishing",
];

function emptyCounts(): QueueCounts {
  const counts = {} as QueueCounts;
  for (const status of JOB_STATUSES) counts[status] = 0;
  return counts;
}

// Filtra tenant_id explicitamente, sem depender só da RLS: a role que roda
// hoje em dev/CI (postgres, superusuário) tem BYPASSRLS, então a policy de
// 0002 não é de fato aplicada nesse ambiente — sem este filtro, cada chamada
// devolveria a contagem de todo tenant, somada tantas vezes quanto
// `tenantIds.length` em operatorQueuePanel.
export async function tenantQueueCounts(
  tx: Transaction<Database>,
  tenantId: string,
): Promise<QueueCounts> {
  const rows = await tx
    .selectFrom("jobs")
    .select("status")
    .select((eb) => eb.fn.countAll<string>().as("count"))
    .where("tenant_id", "=", tenantId)
    .groupBy("status")
    .execute();
  const counts = emptyCounts();
  for (const row of rows) {
    counts[row.status as JobStatus] = Number(row.count);
  }
  return counts;
}

/** Painel somado em todos os tenants informados, mais o kill switch. */
export async function operatorQueuePanel(
  db: Kysely<Database>,
  tenantTx: TenantTx,
  tenantIds: readonly string[],
): Promise<QueuePanel> {
  const byStatus = emptyCounts();
  for (const tenantId of tenantIds) {
    const counts = await tenantTx.run(tenantId, (tx) =>
      tenantQueueCounts(tx, tenantId),
    );
    for (const status of JOB_STATUSES) byStatus[status] += counts[status];
  }
  const totalInFlight = IN_FLIGHT.reduce((sum, s) => sum + byStatus[s], 0);
  return { byStatus, totalInFlight, killSwitch: await killSwitchState(db) };
}
