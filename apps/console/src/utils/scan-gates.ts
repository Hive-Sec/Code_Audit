export type GateState = "configure" | "scope" | "run" | "demo-complete";
export type GateAction = "review" | "approve" | "reject";

/** Aprovação é sempre explícita: só uma ação do usuário move o gate adiante. */
export function advanceGate(state: GateState, action: GateAction): GateState {
  if (state === "configure" && action === "review") return "scope";
  if (state === "scope" && action === "approve") return "run";
  if (state === "run" && action === "approve") return "demo-complete";
  if ((state === "scope" || state === "run") && action === "reject") {
    return "configure";
  }
  return state;
}
