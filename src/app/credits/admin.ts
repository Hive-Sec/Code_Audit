// Atribuição manual de crédito pelo operador (RF-CRD-02, KAN-48). O operador
// diz quantos créditos, o motivo (obrigatório) e a referência (opcional). A
// operação grava no ledger e na trilha de auditoria.
import type { Transaction } from "kysely";
import { appendAudit } from "../audit/audit.repository";
import type { Database } from "../database/database";
import { grantCredits } from "./ledger";

export interface GrantRequest {
  tenantId: string;
  /** Quem está concedendo: `userId` do operador logado. */
  operatorId: string;
  amount: bigint;
  reason: string;
  /** Referência livre: número do contrato, nota fiscal, etc. */
  ref?: string;
}

/**
 * RF-CRD-02: atribui crédito manualmente e registra quem fez (audit trail).
 * Recusa razão vazia (o spec pede motivo obrigatório).
 */
export async function grantManual(
  tx: Transaction<Database>,
  req: GrantRequest,
): Promise<void> {
  if (!req.reason.trim())
    throw new Error("reason is required for manual grant");
  await grantCredits(
    tx,
    { tenantId: req.tenantId, createdBy: req.operatorId },
    {
      amount: req.amount,
      entryType: "grant",
      reason: req.reason,
      ref: req.ref,
    },
  );
  await appendAudit(
    tx,
    { tenantId: req.tenantId },
    {
      actor_type: "operator",
      actor_id: req.operatorId,
      action: "grant_credit",
      target: req.tenantId,
      params: {
        amount: Number(req.amount),
        reason: req.reason,
        ref: req.ref ?? null,
      },
    },
  );
}
