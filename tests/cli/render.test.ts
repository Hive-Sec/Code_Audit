import { describe, expect, test } from "bun:test";
import { toJsonReport } from "../../src/cli/render/json";
import { mdEscape, renderMarkdown } from "../../src/cli/render/markdown";
import {
  clean,
  locationOf,
  makeColors,
  paintSeverity,
  renderBanner,
  renderSummary,
  renderTable,
  renderText,
  scannerLine,
} from "../../src/cli/render/pretty";
import { toCliSarif } from "../../src/cli/render/sarif";
import { ANSI, finding, result } from "./fixtures";

const on = makeColors(true);
const off = makeColors(false);
const ESC = "\u001b[";

describe("severity colors (§6.1)", () => {
  test("critical bold red, high red, medium yellow, low blue, info dim", () => {
    expect(paintSeverity(on, "critical", "x")).toBe(
      `${ESC}1m${ESC}31mx${ESC}39m${ESC}22m`,
    );
    expect(paintSeverity(on, "high", "x")).toBe(`${ESC}31mx${ESC}39m`);
    expect(paintSeverity(on, "medium", "x")).toBe(`${ESC}33mx${ESC}39m`);
    expect(paintSeverity(on, "low", "x")).toBe(`${ESC}34mx${ESC}39m`);
    expect(paintSeverity(on, "info", "x")).toBe(`${ESC}2mx${ESC}22m`);
  });

  test("colors off produce plain text", () => {
    expect(paintSeverity(off, "critical", "x")).toBe("x");
  });
});

describe("findings table (§6.4)", () => {
  const rows = [
    finding({
      severity: "high",
      file: "src/config.py",
      line_start: 12,
      rule_id: "github-pat",
      source: "gitleaks",
    }),
    finding({
      severity: "low",
      file: "go.mod",
      source: "osv",
      rule_id: "CVE-2024-1234",
      evidence: "github.com/x/y@1.2",
    }),
  ];

  test("aligned box table with badges, without ANSI when colors are off", () => {
    const t = renderTable(rows, off);
    expect(t).not.toMatch(ANSI);
    const lines = t.trimEnd().split("\n");
    expect(lines[0]?.startsWith("  ╭")).toBe(true);
    expect(lines[1]).toContain("│ SEV │ FILE:LINE");
    expect(lines[3]).toContain("│ HGH │ src/config.py:12");
    expect(lines[4]).toContain("│ LOW │ go.mod (github.com/x/y@1.2)");
    expect(lines.at(-1)?.startsWith("  ╰")).toBe(true);
    // todas as linhas com a mesma largura
    expect(new Set(lines.map((l) => [...l].length)).size).toBe(1);
  });

  test("badge colored by severity when colors are on", () => {
    const t = renderTable(rows, on);
    expect(t).toContain(`${ESC}31mHGH${ESC}39m`);
    expect(t).toContain(`${ESC}34mLOW${ESC}39m`);
  });

  test("never shows evidence for non-dependency findings", () => {
    const t = renderTable([finding({ evidence: "const k = gh***Oi" })], off);
    expect(t).not.toContain("gh***Oi");
    expect(
      locationOf(finding({ source: "trivy", evidence: "AVD-DS-0002" })),
    ).toBe("src/a.ts:3");
    expect(
      locationOf(finding({ source: "trivy", evidence: "pkg (MIT)" })),
    ).toBe("src/a.ts:3");
  });

  test("long cells are truncated and control characters neutralized", () => {
    const t = renderTable(
      [
        finding({
          file: `${"a/".repeat(40)}x.ts`,
          rule_id: "evil\u001b[31mrule",
        }),
      ],
      off,
    );
    expect(t).toContain("…");
    expect(t).not.toMatch(ANSI);
    expect(clean("a\u001b[2Jb\u009bc\nd")).toBe("a?[2Jb?c?d");
  });
});

describe("summary (§6.5) and banner (§6.2)", () => {
  test("counts by severity, duplicates and total time", () => {
    const s = renderSummary(
      result([
        finding({ severity: "critical" }),
        finding({ severity: "medium" }),
        finding({ severity: "medium" }),
      ]),
      off,
    );
    expect(s).toContain("Summary — 3 findings across 1 scanner (3.9s)");
    expect(s).toContain("critical 1    high 0    medium 2    low 0    info 0");
    expect(s).toContain("duplicates removed: 1");
  });

  test("zero findings is a green success line", () => {
    expect(renderSummary(result([]), on)).toContain(`${ESC}32mNo findings`);
  });

  test("banner carries target, scanner count and UTC time", () => {
    const b = renderBanner(
      "./meu-repo",
      4,
      new Date("2026-12-08T14:32:59Z"),
      off,
    );
    expect(b).toContain("██╗  ██╗██╗██╗   ██╗███████╗");
    expect(b).toContain(
      "hive audit ./meu-repo — 4 scanners · 2026-12-08 14:32 UTC",
    );
  });

  test("fancy text output wraps the summary in a box", () => {
    const t = renderText(result([finding()]), {
      colors: off,
      quiet: false,
      fancy: true,
    });
    expect(t).toContain("╭");
    expect(t).toContain("Summary — 1 finding across 1 scanner");
    expect(t).not.toContain("hive 0.1.0");
  });

  test("scanner progress lines", () => {
    expect(
      scannerLine(off, "gitleaks", "8.30.1", {
        kind: "done",
        findings: 3,
        elapsedMs: 1200,
      }),
    ).toBe("  ✔ gitleaks         8.30.1    3 findings   (1.2s)");
    expect(
      scannerLine(off, "osv", "2.7.0", {
        kind: "running",
        frame: "⠋",
        elapsedMs: 1800,
      }),
    ).toContain("⠋ osv-scanner      2.7.0     …");
    expect(
      scannerLine(off, "gitleaks", "", {
        kind: "failed",
        message: "binary not found",
      }),
    ).toBe("  ✖ gitleaks         failed: binary not found");
  });
});

describe("json (§7 stable contract)", () => {
  test("Finding[] plus metadata block", () => {
    const f = finding({ severity: "high" });
    const j = toJsonReport(result([f]));
    expect(j.schema).toBe("hive-cli/1");
    expect(j.tool).toEqual({ name: "hive", version: "0.1.0" });
    expect(j.generated_at).toBe("2026-12-08T14:32:00.000Z");
    expect(j.findings).toEqual([f]);
    expect(j.summary.high).toBe(1);
    expect(j.summary.total).toBe(1);
    expect(j.scanners[0]).toEqual({
      scanner: "gitleaks",
      version: "8.30.1",
      duration_ms: 1200,
      findings: 1,
    });
    expect(j.duplicates).toBe(1);
  });
});

describe("sarif (via toSarif)", () => {
  test("SARIF 2.1.0 with one result per finding and levels by severity", () => {
    const s = toCliSarif(
      result([
        finding({ severity: "critical", rule_id: "r1", fingerprint: "a" }),
        finding({ severity: "low", rule_id: "r2", fingerprint: "b" }),
      ]),
    );
    expect(s.version).toBe("2.1.0");
    expect(s.runs[0]?.tool.driver.name).toBe("hive-code-audit");
    expect(s.runs[0]?.tool.driver.version).toBe("0.1.0");
    expect(s.runs[0]?.results.map((r) => r.level)).toEqual(["error", "note"]);
    expect(
      s.runs[0]?.results[0]?.locations[0]?.physicalLocation.artifactLocation
        .uri,
    ).toBe("src/a.ts");
  });
});

describe("markdown", () => {
  test("table and summary for a PR, escaped", () => {
    const md = renderMarkdown(
      result([finding({ title: "a|b <script>", file: "x_y.ts" })]),
    );
    expect(md).toContain("## HIVE audit — ./repo");
    expect(md).toContain("| critical | high | medium | low | info |");
    expect(md).toContain("| 0 | 0 | 1 | 0 | 0 |");
    expect(md).toContain(
      "| medium | x\\_y.ts:3 | rule.x | a\\|b \\<script\\> | semgrep |",
    );
    expect(md).not.toMatch(ANSI);
    expect(mdEscape("`*#")).toBe("\\`\\*\\#");
  });

  test("no findings", () => {
    expect(renderMarkdown(result([]))).toContain("No findings.");
  });
});
