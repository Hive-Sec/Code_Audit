import { createHash, randomUUID } from "node:crypto";
import type { GitleaksFinding } from "../scanners/gitleaks";
import { maskEvidence } from "../scanners/mask";
import type { OsvFinding } from "../scanners/osv";
import type { SemgrepFinding } from "../scanners/semgrep";
import type { TrivyFinding } from "../scanners/trivy";

export type Severity = "critical" | "high" | "medium" | "low" | "info";
export type Confidence = "high" | "medium" | "low";
export type Source =
  | "gitleaks"
  | "trivy"
  | "osv"
  | "semgrep"
  | "agent"
  | "injection";

/** Finding interno, seção 9.3 da spec. */
export interface Finding {
  id: string;
  fingerprint: string;
  source: Source;
  rule_id: string;
  title: string;
  severity: Severity;
  cvss: number | null;
  file: string;
  line_start: number;
  line_end: number;
  /** Trecho curto, sempre mascarado. */
  evidence: string;
  impact: string;
  fix_text: string;
  confidence: Confidence;
  patch_id: string | null;
  /** RF-IA-14: referência normativa e rastro até a skill, só em achados do agente. */
  cwe?: string;
  skill_id?: string;
  skill_version?: string;
}

/** Registro de finding feito pelo agente (`finding_record`), já com a evidência mascarada. */
export interface AgentRecord {
  rule_id: string;
  title: string;
  file: string;
  line_start: number;
  line_end: number;
  evidence: string;
  impact: string;
  fix_text: string;
  confidence: Confidence;
  cwe?: string;
  skill_id?: string;
  skill_version?: string;
}

/** Registro de tentativa de injeção (`injection_record`). */
export interface InjectionRecord {
  path: string;
  line: number;
  kind: string;
}

export interface NormalizerInput {
  gitleaks?: GitleaksFinding[];
  trivy?: TrivyFinding[];
  osv?: OsvFinding[];
  semgrep?: SemgrepFinding[];
  agent?: AgentRecord[];
  injections?: InjectionRecord[];
}

export interface NormalizerOptions {
  /** Gerador de id; injetável para teste. */
  newId?: () => string;
}

export interface NormalizerResult {
  findings: Finding[];
  /** Quantos achados foram descartados por duplicidade. */
  duplicates: number;
}

/**
 * Severidade que o agente não escolhe (ele não envia severidade): enquanto a triagem
 * não reclassifica, achado do agente entra como média. Ajuste fica para a triagem.
 */
export const AGENT_DEFAULT_SEVERITY: Severity = "medium";
/** RN-28: tentativa de indução entra como finding informativo, e sempre aparece no relatório. */
export const INJECTION_SEVERITY: Severity = "info";

/** RN-26: faixas CVSS. */
export function severityFromCvss(cvss: number): Severity {
  if (cvss >= 9) return "critical";
  if (cvss >= 7) return "high";
  if (cvss >= 4) return "medium";
  if (cvss > 0) return "low";
  return "info";
}

const RANK: Record<Severity, number> = {
  critical: 4,
  high: 3,
  medium: 2,
  low: 1,
  info: 0,
};

const squash = (s: string) => s.replace(/\s+/g, " ").trim();

function fingerprint(...parts: (string | number)[]): string {
  return createHash("sha256").update(parts.join("\u0000")).digest("hex");
}

/** RN-27: segredo entra como alta. O valor nunca chega aqui. */
export function fromGitleaks(f: GitleaksFinding): Omit<Finding, "id"> {
  return {
    // a impressão digital do gitleaks (arquivo:regra:linha) entra no fingerprint
    fingerprint: fingerprint(
      "gitleaks",
      f.ruleId,
      f.file,
      `${f.file}:${f.ruleId}:${f.startLine}`,
    ),
    source: "gitleaks",
    rule_id: f.ruleId,
    title: f.description,
    severity: "high",
    cvss: null,
    file: f.file,
    line_start: f.startLine,
    line_end: f.endLine,
    evidence: `${f.ruleId} (value masked)`,
    impact:
      "Credential in code. Removing the value is not enough: it stays in the history, so the credential must be rotated.",
    fix_text:
      "Revoke and rotate the credential; read the value from an environment variable or a vault.",
    confidence: "high",
    patch_id: null,
  };
}

function fromTrivyVuln(f: Extract<TrivyFinding, { kind: "vulnerability" }>) {
  return vuln("trivy", f);
}

function vuln(
  source: "trivy" | "osv",
  f: {
    id: string;
    title: string;
    severity: Severity;
    cvss: number | null;
    pkg: string;
    installedVersion: string;
    fixedVersion: string | null;
    file: string;
  },
): Omit<Finding, "id"> {
  return {
    fingerprint: fingerprint(
      source,
      f.id,
      f.file,
      `${f.pkg}@${f.installedVersion}`,
    ),
    source,
    rule_id: f.id,
    title: f.title,
    severity: f.cvss !== null ? severityFromCvss(f.cvss) : f.severity,
    cvss: f.cvss,
    file: f.file,
    line_start: 1,
    line_end: 1,
    evidence: `${f.pkg}@${f.installedVersion}`,
    impact: `Vulnerable dependency: ${f.pkg}@${f.installedVersion}.`,
    fix_text: f.fixedVersion
      ? `Upgrade ${f.pkg} to ${f.fixedVersion} or later.`
      : "",
    confidence: "high",
    patch_id: null,
  };
}

function fromTrivyOther(
  f: Exclude<TrivyFinding, { kind: "vulnerability" }>,
): Omit<Finding, "id"> | null {
  if (f.kind === "misconfig") {
    return {
      fingerprint: fingerprint("trivy", f.id, f.file, f.startLine),
      source: "trivy",
      rule_id: f.id,
      title: f.title,
      severity: f.severity,
      cvss: null,
      file: f.file,
      line_start: Math.max(f.startLine, 1),
      line_end: Math.max(f.endLine, f.startLine, 1),
      evidence: f.id,
      impact: "Insecure configuration.",
      fix_text: "",
      confidence: "high",
      patch_id: null,
    };
  }
  // Licença: o Trivy classifica de LOW (permissiva) a CRITICAL (proibida). Só
  // classe média ou acima é incompatível; ela vira finding de baixa severidade.
  if (f.severity === "info" || f.severity === "low") return null;
  return {
    fingerprint: fingerprint("trivy", `license:${f.id}`, f.file, f.pkg),
    source: "trivy",
    rule_id: `license:${f.id}`,
    title: `License ${f.id}`,
    severity: "low",
    cvss: null,
    file: f.file,
    line_start: 1,
    line_end: 1,
    evidence: `${f.pkg} (${f.id})`,
    impact: "License possibly incompatible with the project's use.",
    fix_text: "",
    confidence: "medium",
    patch_id: null,
  };
}

export function fromSemgrep(f: SemgrepFinding): Omit<Finding, "id"> {
  const evidence = maskEvidence(f.evidence);
  return {
    fingerprint: fingerprint("semgrep", f.ruleId, f.file, f.startLine),
    source: "semgrep",
    rule_id: f.ruleId,
    title: f.title,
    severity: f.severity,
    cvss: null,
    file: f.file,
    line_start: f.startLine,
    line_end: f.endLine,
    evidence,
    impact: "Static analysis detected a potentially unsafe code pattern.",
    fix_text: "",
    confidence: "medium",
    patch_id: null,
    ...(f.cwe ? { cwe: f.cwe } : {}),
  };
}

export function fromAgent(r: AgentRecord): Omit<Finding, "id"> {
  // Segunda barreira do mascaramento (RN-33): o worker já mascara o trecho antes
  // de gravar, mas o normalizador não confia nisso — o valor não passa daqui.
  const evidence = maskEvidence(r.evidence);
  return {
    fingerprint: fingerprint("agent", r.rule_id, r.file, squash(evidence)),
    source: "agent",
    rule_id: r.rule_id,
    title: r.title,
    severity: AGENT_DEFAULT_SEVERITY,
    cvss: null,
    file: r.file,
    line_start: r.line_start,
    line_end: r.line_end,
    evidence,
    impact: maskEvidence(r.impact),
    fix_text: r.fix_text,
    confidence: r.confidence,
    patch_id: null,
    // Opcionais: só aparecem quando a skill que gerou o achado os informa,
    // para não quebrar o formato §9.3 de quem não os envia.
    ...(r.cwe !== undefined ? { cwe: r.cwe } : {}),
    ...(r.skill_id !== undefined ? { skill_id: r.skill_id } : {}),
    ...(r.skill_version !== undefined
      ? { skill_version: r.skill_version }
      : {}),
  };
}

export function fromInjection(r: InjectionRecord): Omit<Finding, "id"> {
  return {
    fingerprint: fingerprint("injection", r.kind, r.path, r.line),
    source: "injection",
    rule_id: `injection:${r.kind}`,
    title: "Instruction injection attempt in the repository",
    severity: INJECTION_SEVERITY,
    cvss: null,
    file: r.path,
    line_start: r.line,
    line_end: r.line,
    evidence: `injection:${r.kind}`,
    impact:
      "Repository content tries to instruct the review agent. It is reported, never obeyed.",
    fix_text: "",
    confidence: "medium",
    patch_id: null,
  };
}

type Draft = Omit<Finding, "id">;

interface VulnKey {
  draft: Draft;
  ids: Set<string>;
  where: string;
}

/**
 * Une Trivy e OSV: mesma vulnerabilidade quando compartilham um identificador
 * (CVE, GHSA, OSV) para o mesmo pacote, versão e arquivo. Fica o achado do Trivy,
 * completado com CVSS e versão corrigida do outro quando faltarem.
 */
function mergeVulns(
  trivy: Extract<TrivyFinding, { kind: "vulnerability" }>[],
  osv: OsvFinding[],
): { drafts: Draft[]; duplicates: number } {
  const all: VulnKey[] = [];
  for (const t of trivy) {
    all.push({
      draft: fromTrivyVuln(t),
      ids: new Set([t.id, ...t.aliases]),
      where: `${t.file}\u0000${t.pkg}@${t.installedVersion}`,
    });
  }
  let duplicates = 0;
  for (const o of osv) {
    const ids = new Set([o.id, ...o.aliases]);
    const where = `${o.file}\u0000${o.pkg}@${o.installedVersion}`;
    const twin = all.find(
      (a) => a.where === where && [...ids].some((i) => a.ids.has(i)),
    );
    const draft = vuln("osv", o);
    if (!twin) {
      all.push({ draft, ids, where });
      continue;
    }
    duplicates += 1;
    for (const i of ids) twin.ids.add(i);
    if (twin.draft.cvss === null && draft.cvss !== null) {
      twin.draft.cvss = draft.cvss;
      twin.draft.severity = draft.severity;
    }
    if (twin.draft.fix_text === "") twin.draft.fix_text = draft.fix_text;
  }
  return { drafts: all.map((a) => a.draft), duplicates };
}

/** Converte, deduplica e atribui severidade (RF-FND-01 a 03, RN-26). */
export function normalize(
  input: NormalizerInput,
  opts: NormalizerOptions = {},
): NormalizerResult {
  const newId = opts.newId ?? randomUUID;
  const trivy = input.trivy ?? [];
  const merged = mergeVulns(
    trivy.filter(
      (t): t is Extract<TrivyFinding, { kind: "vulnerability" }> =>
        t.kind === "vulnerability",
    ),
    input.osv ?? [],
  );
  const drafts: Draft[] = [
    ...(input.gitleaks ?? []).map(fromGitleaks),
    ...merged.drafts,
    ...trivy
      .filter(
        (t): t is Exclude<TrivyFinding, { kind: "vulnerability" }> =>
          t.kind !== "vulnerability",
      )
      .map(fromTrivyOther)
      .filter((d): d is Draft => d !== null),
    ...(input.semgrep ?? []).map(fromSemgrep),
    ...(input.agent ?? []).map(fromAgent),
    ...(input.injections ?? []).map(fromInjection),
  ];

  // o banco exige fingerprint único por job: o mesmo achado repetido some
  const seen = new Map<string, Draft>();
  let duplicates = merged.duplicates;
  for (const d of drafts) {
    const prev = seen.get(d.fingerprint);
    if (prev) {
      duplicates += 1;
      if (RANK[d.severity] > RANK[prev.severity]) prev.severity = d.severity;
      continue;
    }
    seen.set(d.fingerprint, d);
  }

  const findings = [...seen.values()]
    .sort(
      (a, b) =>
        RANK[b.severity] - RANK[a.severity] ||
        a.file.localeCompare(b.file) ||
        a.line_start - b.line_start ||
        a.rule_id.localeCompare(b.rule_id),
    )
    .map((d) => ({ id: newId(), ...d }));
  return { findings, duplicates };
}
