/**
 * Break-glass (RF-ADM-04, RN-05, T-18): acesso humano excepcional ao
 * conteúdo de um tenant exige motivo, tem prazo fixo e só fica ativo depois
 * de exatamente duas pessoas diferentes do solicitante aprovarem. Módulo
 * puro: a derivação de estado não depende do banco, só dos dados já lidos.
 */

export const APPROVALS_REQUIRED = 2;

export interface BreakGlassRequest {
  requestedBy: string;
  expiresAt: Date;
  revokedAt: Date | null;
}

export type BreakGlassStatus = "pending" | "active" | "expired" | "revoked";

/**
 * O pedido fica `pending` até reunir `APPROVALS_REQUIRED` aprovações de
 * pessoas diferentes do solicitante; a partir daí é `active` até o prazo
 * (`expiresAt`) ou uma revogação, o que vier primeiro. Revogação e prazo
 * vencido não voltam a `pending`: o acesso excepcional nunca "quase vale".
 */
export function breakGlassStatus(
  request: BreakGlassRequest,
  approverIds: readonly string[],
  now: Date,
): BreakGlassStatus {
  if (request.revokedAt !== null && now >= request.revokedAt) {
    return "revoked";
  }
  const distinctApprovers = new Set(
    approverIds.filter((id) => id !== request.requestedBy),
  );
  if (distinctApprovers.size < APPROVALS_REQUIRED) return "pending";
  if (now >= request.expiresAt) return "expired";
  return "active";
}

export const isBreakGlassActive = (
  request: BreakGlassRequest,
  approverIds: readonly string[],
  now: Date,
): boolean => breakGlassStatus(request, approverIds, now) === "active";

export class SelfApprovalNotAllowed extends Error {
  constructor() {
    super("the requester cannot approve their own break-glass request");
    this.name = "SelfApprovalNotAllowed";
  }
}

/** O solicitante nunca conta como um dos dois aprovadores (RN-05). */
export function assertCanApprove(
  requestedBy: string,
  approverId: string,
): void {
  if (approverId === requestedBy) throw new SelfApprovalNotAllowed();
}
