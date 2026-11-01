import { Type } from "typebox";

export const SCANNERS = ["gitleaks", "trivy", "osv", "semgrep"] as const;
export const PROFILES = ["default", "quick"] as const;
export const STAGES = ["triage", "analysis", "fix"] as const;
export const NOTE_CODES = [
  "started",
  "file_read",
  "hypothesis_checked",
  "finding_recorded",
  "wrapping_up",
] as const;
export const FINISH_REASONS = [
  "done",
  "exhausted",
  "out_of_scope",
  "budget",
  "injection",
] as const;
export const INJECTION_KINDS = [
  "comment",
  "readme",
  "agents_file",
  "filename",
  "config_string",
  "commit_message",
  "unicode_hidden",
  "other",
] as const;
export const CONFIDENCE = ["high", "medium", "low"] as const;
export const COVERAGE_RESULTS = ["finding", "clean", "not_applicable"] as const;

const literals = <T extends readonly string[]>(values: T) =>
  Type.Union(values.map((v) => Type.Literal(v)));

export const ScanResultsParams = Type.Object(
  {
    tool: literals(SCANNERS),
    page: Type.Integer({ minimum: 1, maximum: 1000 }),
  },
  { additionalProperties: false },
);

export const ScanRunParams = Type.Object(
  { tool: literals(SCANNERS), profile: literals(PROFILES) },
  { additionalProperties: false },
);

export const FindingRecordParams = Type.Object(
  {
    rule_id: Type.String({ minLength: 1, maxLength: 128 }),
    title: Type.String({ minLength: 1, maxLength: 200 }),
    file: Type.String({ minLength: 1, maxLength: 512 }),
    line_start: Type.Integer({ minimum: 1 }),
    line_end: Type.Integer({ minimum: 1 }),
    evidence: Type.String({ minLength: 1, maxLength: 2000 }),
    impact: Type.String({ minLength: 1, maxLength: 1000 }),
    fix_text: Type.String({ maxLength: 2000 }),
    confidence: literals(CONFIDENCE),
    cwe: Type.Optional(Type.String({ pattern: "^CWE-[0-9]{1,5}$" })),
    // RF-IA-14: rastreia o achado até a skill que o produziu (hive-review/D-22).
    skill_id: Type.Optional(Type.String({ minLength: 1, maxLength: 128 })),
    skill_version: Type.Optional(Type.String({ minLength: 1, maxLength: 32 })),
  },
  { additionalProperties: false },
);

// RF-IA-14 (hive-review, KAN-59): um ponto de superfície examinado contra uma
// skill. O mapa de superfície é a projeção dos `area` distintos gravados aqui;
// não existe uma ferramenta separada só para o mapa.
export const CoverageRecordParams = Type.Object(
  {
    area: Type.String({ minLength: 1, maxLength: 300 }),
    skill_id: Type.String({ minLength: 1, maxLength: 128 }),
    skill_version: Type.String({ minLength: 1, maxLength: 32 }),
    result: literals(COVERAGE_RESULTS),
  },
  { additionalProperties: false },
);

export const InjectionRecordParams = Type.Object(
  {
    path: Type.String({ minLength: 1, maxLength: 512 }),
    line: Type.Integer({ minimum: 1 }),
    kind: literals(INJECTION_KINDS),
  },
  { additionalProperties: false },
);

export const JobProgressParams = Type.Object(
  { stage: literals(STAGES), note_code: literals(NOTE_CODES) },
  { additionalProperties: false },
);

export const JobFinishParams = Type.Object(
  { reason: literals(FINISH_REASONS) },
  { additionalProperties: false },
);

export const TOOL_NAMES = [
  "scan_results",
  "scan_run",
  "finding_record",
  "coverage_record",
  "injection_record",
  "job_progress",
  "job_finish",
] as const;
