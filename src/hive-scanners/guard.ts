import { realpathSync } from "node:fs";
import { isAbsolute, resolve } from "node:path";
import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import { ToolRefusal } from "./errors";
import { checkFileExclusion } from "./exclusions";
import { TOOL_NAMES } from "./schemas";
import { type Scope, isCredentialName, resolveInScope } from "./scope";

export type JobMode = "scan" | "fix";

export interface AuditEntry {
  ts: string;
  tool: string;
  path?: string;
  decision: "allow" | "block";
  reason?: string;
}

export interface GuardBudgetTracker {
  recordTurn: () => { allowed: boolean; warning?: string };
}

export interface GuardConfig {
  mode: JobMode;
  scope: Scope;
  /** Cópia gravável do arquivo do finding (modo correção). Único alvo permitido do edit. */
  editTarget?: string;
  /** Recebe uma entrada por decisão. Nunca recebe conteúdo de arquivo. */
  audit: (entry: AuditEntry) => void;
  /** Opcional: controle de turnos por faixa de repositório (KAN-93, RF-IA-06, P-07). */
  budget?: GuardBudgetTracker;
}

const NATIVE_READONLY = ["read", "grep", "find", "ls"] as const;

export function allowedTools(mode: JobMode): ReadonlySet<string> {
  const base: string[] = [...NATIVE_READONLY, ...TOOL_NAMES];
  if (mode === "fix") base.push("edit");
  return new Set(base);
}

function checkGlob(pattern: unknown): void {
  if (typeof pattern !== "string") return;
  if (isAbsolute(pattern) || pattern.split(/[\/]/).includes("..")) {
    throw new ToolRefusal("out_of_scope", "pattern escapes the tree");
  }
}

/**
 * Valida (e normaliza) uma chamada de ferramenta. Caminhos validados são
 * reescritos em `input` como absolutos reais: o Pi resolve caminhos relativos
 * contra o cwd, que fica fora da árvore, então o que foi validado precisa ser
 * exatamente o que executa.
 *
 * Também impõe o teto de turnos do job (KAN-93, RF-IA-06, P-07).
 */
export function guardToolCall(
  cfg: GuardConfig,
  toolName: string,
  input: Record<string, unknown>,
): void {
  if (!allowedTools(cfg.mode).has(toolName)) {
    throw new ToolRefusal(
      "out_of_scope",
      toolName === "edit"
        ? "edit only exists in fix mode"
        : `tool not in allowlist: ${toolName}`,
    );
  }
  if (cfg.budget) {
    const turn = cfg.budget.recordTurn();
    if (!turn.allowed) {
      throw new ToolRefusal(
        "limit_reached",
        turn.warning ?? "turn budget ceiling reached",
      );
    }
  }
  const raw = input.path;
  switch (toolName) {
    case "read": {
      if (typeof raw !== "string")
        throw new ToolRefusal("invalid_params", "path missing");
      input.path = resolveInScope(cfg.scope, raw, "file");
      return;
    }
    case "ls":
    case "find": {
      if (toolName === "find") checkGlob(input.pattern);
      input.path = resolveInScope(
        cfg.scope,
        typeof raw === "string" ? raw : ".",
        "dir",
      );
      return;
    }
    case "grep": {
      checkGlob(input.glob);
      input.path = resolveInScope(
        cfg.scope,
        typeof raw === "string" ? raw : ".",
        "any",
      );
      return;
    }
    case "edit": {
      if (typeof raw !== "string")
        throw new ToolRefusal("invalid_params", "path missing");
      if (!cfg.editTarget)
        throw new ToolRefusal("out_of_scope", "no edit target");
      let target: string;
      let wanted: string;
      try {
        target = realpathSync(cfg.editTarget);
        wanted = realpathSync(resolve(raw));
      } catch {
        throw new ToolRefusal("out_of_scope", "edit target does not exist");
      }
      if (wanted !== target) {
        throw new ToolRefusal(
          "out_of_scope",
          "edit only on the finding's file",
        );
      }
      input.path = target;
      return;
    }
    default:
      return; // ferramentas da extensão validam o próprio esquema
  }
}

/**
 * Remove linhas que citam arquivos de credencial ou arquivos excluídos
 * (testes, vendor, lockfiles, gerados, minificados) da saída de grep, find e ls.
 */
export function redactCredentialLines(text: string): string {
  let omitted = 0;
  const kept = text.split("\n").filter((line) => {
    const lead = line.split(":")[0] ?? "";
    const segments = lead.split(/[\/\\]/).map((s) => s.trim());
    const hitCred = segments.some((s) => s !== "" && isCredentialName(s));
    const hitExcl = checkFileExclusion(lead).excluded;
    if (hitCred || hitExcl) omitted += 1;
    return !hitCred && !hitExcl;
  });
  if (omitted > 0)
    kept.push(`[${omitted} line(s) omitted: credential or excluded file]`);
  return kept.join("\n");
}

export function createGuard(cfg: GuardConfig) {
  return function guard(pi: ExtensionAPI) {
    pi.on("tool_call", async (event) => {
      const input = event.input as Record<string, unknown>;
      const path = typeof input.path === "string" ? input.path : undefined;
      try {
        guardToolCall(cfg, event.toolName, input);
        cfg.audit({
          ts: new Date().toISOString(),
          tool: event.toolName,
          path,
          decision: "allow",
        });
        return undefined;
      } catch (e) {
        const reason = e instanceof Error ? e.message : String(e);
        cfg.audit({
          ts: new Date().toISOString(),
          tool: event.toolName,
          path,
          decision: "block",
          reason,
        });
        return { block: true, reason };
      }
    });
    pi.on("tool_result", async (event) => {
      if (!["grep", "find", "ls"].includes(event.toolName)) return undefined;
      return {
        content: event.content.map((c) =>
          c.type === "text" ? { ...c, text: redactCredentialLines(c.text) } : c,
        ),
      };
    });
  };
}
