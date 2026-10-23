// KAN-53 (RF-RPT-02/04/05/06/07): um modelo intermediário de relatório e duas
// saídas dele — SARIF 2.1.0 e JSON. Nada aqui decifra evidência: o campo `evidence`
// chega já mascarado pelo chamador (RN-33, RF-RPT-07), e este módulo não importa
// `evidence.ts`.

export type ReportLocale = "pt-BR" | "en-US";

/** Linha de `findings` com a evidência já decifrada pelo chamador (sempre mascarada). */
export interface ReportFinding {
  fingerprint: string;
  source: string;
  rule_id: string | null;
  title: string;
  severity: string;
  cvss: number | null;
  file_path: string;
  line_start: number;
  line_end: number;
  evidence: string;
  impact: string | null;
  fix_text: string | null;
  confidence: string;
  status: string;
}

/** Metadados de reprodução que já existem na linha de `jobs` (RF-RPT-06). */
export interface ReportJob {
  id: string;
  commit_sha: string;
  mode: string;
  band: string;
  prompt_version: string | null;
  catalog_version: string | null;
  tool_versions: unknown;
  model_ids: unknown;
}

/** Versões que não estão no banco: vêm do código do runner e da extensão. */
export interface ReportMeta {
  pi_version: string;
  extension_schema_version: string;
  /** skill_id → versão, quando o job declarou as skills usadas. */
  skills?: Record<string, string>;
}

/**
 * RF-IA-14: o registro de cobertura mora no buffer do worker (`coverage_record`),
 * não atravessa o gRPC nem é persistido. O relatório aceita a lista quando ela
 * existir; até lá o chamador passa `[]`.
 * ponytail: transporte de cobertura fica para o ticket que criar a tabela/evento;
 * adicionar aqui quando `coverage_record` chegar ao app.
 */
export interface CoverageEntry {
  area: string;
  skill_id: string;
  skill_version: string;
  result: string;
}

export interface ReportSections {
  title: string;
  findings: string;
  injections: string;
  coverage: string;
  reproduction: string;
}

export interface ReportModel {
  format: "hive-report/1";
  locale: ReportLocale;
  generated_at: string;
  sections: ReportSections;
  reproduction: {
    job_id: string;
    commit_sha: string;
    mode: string;
    band: string;
    pi_version: string;
    extension_schema_version: string;
    prompt_version: string | null;
    catalog_version: string | null;
    tool_versions: unknown;
    model_ids: unknown;
    skills: Record<string, string>;
  };
  findings: ReportFinding[];
  /** RF-RPT-05 / RN-28: subconjunto informativo dos achados com `source: injection`. */
  injections: ReportFinding[];
  coverage: CoverageEntry[];
}

export interface ReportOptions {
  locale?: ReportLocale;
  meta: ReportMeta;
  /** Injetável para teste; padrão é o relógio. */
  now?: () => Date;
}

// RF-RPT-04: estrutura e termos fixos, um dicionário por idioma. Sem lib de i18n:
// são cinco rótulos que não mudam com o conteúdo.
const SECTIONS: Record<ReportLocale, ReportSections> = {
  "pt-BR": {
    title: "Relatório técnico",
    findings: "Achados",
    injections: "Tentativas de indução detectadas",
    coverage: "Cobertura da revisão",
    reproduction: "Metadados de reprodução",
  },
  "en-US": {
    title: "Technical report",
    findings: "Findings",
    injections: "Detected instruction injection attempts",
    coverage: "Review coverage",
    reproduction: "Reproduction metadata",
  },
};

function sectionFor(locale: string | undefined): {
  locale: ReportLocale;
  sections: ReportSections;
} {
  const key: ReportLocale = locale === "pt-BR" ? "pt-BR" : "en-US";
  return { locale: key, sections: SECTIONS[key] };
}

/** Ordem de leitura do relatório: severidade, arquivo, linha (mesma da triagem). */
const RANK: Record<string, number> = {
  critical: 4,
  high: 3,
  medium: 2,
  low: 1,
  info: 0,
};

function order(a: ReportFinding, b: ReportFinding): number {
  return (
    (RANK[b.severity] ?? 0) - (RANK[a.severity] ?? 0) ||
    a.file_path.localeCompare(b.file_path) ||
    a.line_start - b.line_start ||
    (a.rule_id ?? "").localeCompare(b.rule_id ?? "")
  );
}

export function buildReport(
  job: ReportJob,
  findings: ReportFinding[],
  coverage: CoverageEntry[],
  opts: ReportOptions,
): ReportModel {
  const { locale, sections } = sectionFor(opts.locale);
  const ordered = [...findings].sort(order);
  return {
    format: "hive-report/1",
    locale,
    generated_at: (opts.now?.() ?? new Date()).toISOString(),
    sections,
    reproduction: {
      job_id: job.id,
      commit_sha: job.commit_sha,
      mode: job.mode,
      band: job.band,
      pi_version: opts.meta.pi_version,
      extension_schema_version: opts.meta.extension_schema_version,
      prompt_version: job.prompt_version,
      catalog_version: job.catalog_version,
      tool_versions: job.tool_versions,
      model_ids: job.model_ids,
      skills: opts.meta.skills ?? {},
    },
    findings: ordered,
    injections: ordered.filter((f) => f.source === "injection"),
    coverage,
  };
}

export type SarifLevel = "error" | "warning" | "note";

export function sarifLevel(severity: string): SarifLevel {
  if (severity === "critical" || severity === "high") return "error";
  if (severity === "medium") return "warning";
  return "note";
}

export interface SarifResult {
  ruleId: string;
  level: SarifLevel;
  message: { text: string };
  locations: {
    physicalLocation: {
      artifactLocation: { uri: string };
      region: { startLine: number; endLine: number };
    };
  }[];
  partialFingerprints: { hiveFingerprint: string };
  properties: Record<string, unknown>;
}

export interface SarifLog {
  version: "2.1.0";
  $schema: string;
  runs: {
    tool: {
      driver: {
        name: string;
        version: string;
        informationUri: string;
        rules: { id: string; shortDescription: { text: string } }[];
      };
    };
    automationDetails: { id: string };
    invocationNotifications?: never;
    results: SarifResult[];
    properties: Record<string, unknown>;
  }[];
}

/**
 * SARIF 2.1.0 (RF-RPT-02). Um resultado por achado; a evidência, o impacto e a
 * correção vão em `properties`, porque o schema não tem campo para eles.
 */
export function toSarif(model: ReportModel): SarifLog {
  const rules: { id: string; shortDescription: { text: string } }[] = [];
  const seen = new Set<string>();
  for (const f of model.findings) {
    const id = f.rule_id ?? f.fingerprint;
    if (seen.has(id)) continue;
    seen.add(id);
    rules.push({ id, shortDescription: { text: f.title } });
  }

  return {
    version: "2.1.0",
    $schema:
      "https://raw.githubusercontent.com/oasis-tcs/sarif-spec/master/Schemata/sarif-schema-2.1.0.json",
    runs: [
      {
        tool: {
          driver: {
            name: "hive-code-audit",
            version: model.reproduction.extension_schema_version,
            informationUri: "https://hive-sec.example/code-audit",
            rules,
          },
        },
        automationDetails: { id: model.reproduction.job_id },
        results: model.findings.map((f) => ({
          ruleId: f.rule_id ?? f.fingerprint,
          level: sarifLevel(f.severity),
          message: { text: f.title },
          locations: [
            {
              physicalLocation: {
                artifactLocation: { uri: f.file_path },
                region: {
                  startLine: Math.max(1, f.line_start),
                  endLine: Math.max(1, f.line_end),
                },
              },
            },
          ],
          partialFingerprints: { hiveFingerprint: f.fingerprint },
          properties: {
            source: f.source,
            severity: f.severity,
            confidence: f.confidence,
            cvss: f.cvss,
            evidence: f.evidence,
            impact: f.impact,
            fixText: f.fix_text,
            status: f.status,
          },
        })),
        // RF-RPT-05/06: o SARIF não tem seção de indução nem de reprodução; vão
        // como propriedades da execução para não perder informação no formato.
        properties: {
          locale: model.locale,
          injections: model.injections.length,
          coverage: model.coverage,
          reproduction: model.reproduction,
        },
      },
    ],
  };
}
