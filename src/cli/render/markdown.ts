import { DISPLAY_NAME } from "../doctor";
import { type AuditResult, SEVERITIES } from "../types";
import { CLI_VERSION } from "../version";
import { clean, formatDuration, locationOf, severityCounts } from "./pretty";

/** Escapa o que quebraria a tabela ou viraria marcação/HTML num PR. */
export function mdEscape(text: string): string {
  return clean(text).replace(/[\\`*_[\]<>|#]/g, (ch) => `\\${ch}`);
}

/** Tabela e resumo para colar num PR/issue; sem evidência, como a tabela do terminal. */
export function renderMarkdown(result: AuditResult): string {
  const counts = severityCounts(result.findings);
  const total = result.findings.length;
  const lines: string[] = [
    `## HIVE audit — ${mdEscape(result.target)}`,
    "",
    `${total} finding${total === 1 ? "" : "s"} across ${result.scanners.length} scanner${result.scanners.length === 1 ? "" : "s"} in ${formatDuration(result.durationMs)} · duplicates removed: ${result.duplicates} · hive ${CLI_VERSION}`,
    "",
    `| ${SEVERITIES.join(" | ")} |`,
    `|${SEVERITIES.map(() => "---:").join("|")}|`,
    `| ${SEVERITIES.map((s) => counts[s]).join(" | ")} |`,
    "",
  ];
  if (total > 0) {
    lines.push(
      "| Severity | File:Line | Rule | Title | Source |",
      "|---|---|---|---|---|",
      ...result.findings.map(
        (f) =>
          `| ${f.severity} | ${mdEscape(locationOf(f))} | ${mdEscape(f.rule_id)} | ${mdEscape(f.title)} | ${f.source} |`,
      ),
      "",
    );
  } else {
    lines.push("No findings.", "");
  }
  lines.push(
    "<details><summary>Scanners</summary>",
    "",
    "| Scanner | Version | Findings | Duration |",
    "|---|---|---:|---:|",
    ...result.scanners.map(
      (s) =>
        `| ${DISPLAY_NAME[s.scanner]} | ${s.version} | ${s.findings} | ${formatDuration(s.duration_ms)} |`,
    ),
    "",
    "</details>",
    "",
  );
  return lines.join("\n");
}
