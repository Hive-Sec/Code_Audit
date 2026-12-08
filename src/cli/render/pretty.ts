import boxen from "boxen";
import pc from "picocolors";
import type { Finding, Severity } from "../../normalizer/normalize";
import { DISPLAY_NAME } from "../doctor";
import { type AuditResult, SEVERITIES } from "../types";
import { CLI_VERSION } from "../version";

export type Colors = ReturnType<typeof pc.createColors>;

/** Paleta ligada/desligada explicitamente; nunca depende da detecção do picocolors. */
export function makeColors(enabled: boolean): Colors {
  return pc.createColors(enabled);
}

/** §6.1: a severidade é a cor principal. */
export function paintSeverity(c: Colors, sev: Severity, text: string): string {
  switch (sev) {
    case "critical":
      return c.bold(c.red(text));
    case "high":
      return c.red(text);
    case "medium":
      return c.yellow(text);
    case "low":
      return c.blue(text);
    default:
      return c.dim(text);
  }
}

export const BADGE: Record<Severity, string> = {
  critical: "CRT",
  high: "HGH",
  medium: "MED",
  low: "LOW",
  info: "INF",
};

/**
 * Remove caracteres de controle vindos do repositório auditado (nome de
 * arquivo, regra): impede injeção de sequência ANSI no terminal.
 */
export function clean(text: string): string {
  let out = "";
  for (const ch of text) {
    const code = ch.codePointAt(0) ?? 0;
    out += code < 0x20 || (code >= 0x7f && code <= 0x9f) ? "?" : ch;
  }
  return out;
}

function truncate(text: string, max: number): string {
  const chars = [...text];
  return chars.length <= max ? text : `${chars.slice(0, max - 1).join("")}…`;
}

const width = (s: string) => [...s].length;
const pad = (s: string, n: number) => s + " ".repeat(Math.max(0, n - width(s)));

/** Dependência vulnerável: a evidência do normalizador é só `pacote@versão`. */
const PKG_AT_VERSION = /^\S+@\S+$/;

/** Coluna ARQUIVO:LINHA; dependências mostram o pacote, como no §6.4. */
export function locationOf(f: Finding): string {
  if (
    (f.source === "trivy" || f.source === "osv") &&
    PKG_AT_VERSION.test(f.evidence)
  ) {
    return `${f.file} (${f.evidence})`;
  }
  return `${f.file}:${f.line_start}`;
}

export function severityCounts(findings: Finding[]): Record<Severity, number> {
  const counts: Record<Severity, number> = {
    critical: 0,
    high: 0,
    medium: 0,
    low: 0,
    info: 0,
  };
  for (const f of findings) counts[f.severity] += 1;
  return counts;
}

export function formatDuration(ms: number): string {
  return ms < 1000 ? `${Math.round(ms)}ms` : `${(ms / 1000).toFixed(1)}s`;
}

const MAX = { location: 50, rule: 40, source: 9 };

/** §6.4: tabela alinhada. Sem evidência: o detalhe fica no `--format json`. */
export function renderTable(findings: Finding[], c: Colors): string {
  const rows = findings.map((f) => ({
    sev: f.severity,
    cells: [
      BADGE[f.severity],
      truncate(clean(locationOf(f)), MAX.location),
      truncate(clean(f.rule_id), MAX.rule),
      truncate(clean(f.source), MAX.source),
    ],
  }));
  const header = ["SEV", "FILE:LINE", "RULE", "SOURCE"];
  const widths = header.map((h, i) =>
    Math.max(width(h), ...rows.map((r) => width(r.cells[i] ?? ""))),
  );
  const line = (l: string, m: string, r: string) =>
    c.dim(`  ${l}${widths.map((w) => "─".repeat(w + 2)).join(m)}${r}`);
  const bar = c.dim("│");
  const row = (cells: string[], paint: (i: number, s: string) => string) =>
    `  ${bar}${cells
      .map((cell, i) => ` ${paint(i, pad(cell, widths[i] ?? 0))} `)
      .join(bar)}${bar}`;
  const out = [
    line("╭", "┬", "╮"),
    row(header, (_, s) => c.bold(s)),
    line("├", "┼", "┤"),
    ...rows.map((r) =>
      row(r.cells, (i, s) =>
        i === 0 ? paintSeverity(c, r.sev, s) : i === 1 ? c.cyan(s) : s,
      ),
    ),
    line("╰", "┴", "╯"),
  ];
  return `${out.join("\n")}\n`;
}

/** §6.5: contagem por severidade, duplicatas e tempo total. */
export function renderSummary(result: AuditResult, c: Colors): string {
  const counts = severityCounts(result.findings);
  const total = result.findings.length;
  const n = result.scanners.length;
  const head =
    total === 0
      ? c.green(`No findings — ${n} scanner${n === 1 ? "" : "s"}`)
      : c.bold(
          `Summary — ${total} finding${total === 1 ? "" : "s"} across ${n} scanner${n === 1 ? "" : "s"}`,
        );
  const sevLine = SEVERITIES.map((s) =>
    paintSeverity(c, s, `${s} ${counts[s]}`),
  ).join("    ");
  return [
    `${head} ${c.dim(`(${formatDuration(result.durationMs)})`)}`,
    `  ${sevLine}`,
    `  ${c.dim(`duplicates removed: ${result.duplicates}`)}`,
  ].join("\n");
}

const LOGO = [
  "██╗  ██╗██╗██╗   ██╗███████╗",
  "██║  ██║██║██║   ██║██╔════╝",
  "███████║██║██║   ██║█████╗  ",
  "██╔══██║██║╚██╗ ██╔╝██╔══╝  ",
  "██║  ██║██║ ╚████╔╝ ███████╗",
  "╚═╝  ╚═╝╚═╝  ╚═══╝ ╚══════╝",
];

function utcStamp(d: Date): string {
  return `${d.toISOString().slice(0, 16).replace("T", " ")} UTC`;
}

/** §6.2: banner completo (só pretty em TTY). */
export function renderBanner(
  target: string,
  scannerCount: number,
  now: Date,
  c: Colors,
): string {
  const logo = LOGO.map((l) => `  ${c.cyan(l)}`).join("\n");
  const sub = `  ${c.bold("hive audit")} ${c.cyan(clean(target))} ${c.dim(
    `— ${scannerCount} scanner${scannerCount === 1 ? "" : "s"} · ${utcStamp(now)}`,
  )}`;
  return `\n${logo}\n\n${sub}\n\n`;
}

/** Cabeçalho de uma linha para saída sem TTY. */
export function renderHeaderLine(target: string): string {
  return `hive ${CLI_VERSION} — ${clean(target)}\n`;
}

export interface TextRenderOptions {
  colors: Colors;
  /** Só achados: sem cabeçalho nem resumo. */
  quiet: boolean;
  /** Pretty em TTY: o banner já foi impresso e o resumo vai numa caixa. */
  fancy: boolean;
}

/** `pretty` e `table`: o mesmo corpo; muda só cor e moldura. */
export function renderText(
  result: AuditResult,
  opts: TextRenderOptions,
): string {
  const { colors: c, quiet, fancy } = opts;
  const parts: string[] = [];
  if (!quiet && !fancy) parts.push(renderHeaderLine(result.target));
  if (result.findings.length > 0) {
    parts.push(renderTable(result.findings, c));
  }
  if (!quiet) {
    const summary = renderSummary(result, c);
    parts.push(
      fancy
        ? `${boxen(summary, {
            padding: { left: 1, right: 1, top: 0, bottom: 0 },
            margin: { left: 2, top: 0, bottom: 0, right: 0 },
            borderStyle: "round",
            borderColor: "cyan",
          })}\n`
        : `${summary}\n`,
    );
  }
  return parts.join(fancy ? "\n" : "");
}

/** Linha de scanner concluído/falho para o progresso (§6.3). */
export function scannerLine(
  c: Colors,
  scanner: keyof typeof DISPLAY_NAME,
  version: string,
  status:
    | { kind: "running"; frame: string; elapsedMs: number }
    | { kind: "done"; findings: number; elapsedMs: number }
    | { kind: "failed"; message: string },
): string {
  const name = pad(DISPLAY_NAME[scanner], 16);
  const ver = pad(version, 9);
  if (status.kind === "failed") {
    return `  ${c.bold(c.red("✖"))} ${name} ${c.bold(c.red(`failed: ${clean(status.message)}`))}`;
  }
  if (status.kind === "running") {
    return `  ${c.cyan(status.frame)} ${name} ${c.dim(ver)} ${pad("…", 12)} ${c.dim(`(${formatDuration(status.elapsedMs)})`)}`;
  }
  const count = `${status.findings} finding${status.findings === 1 ? "" : "s"}`;
  return `  ${c.green("✔")} ${name} ${c.dim(ver)} ${pad(count, 12)} ${c.dim(`(${formatDuration(status.elapsedMs)})`)}`;
}
