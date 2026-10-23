import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";

const root = join(import.meta.dir, "..");
const tokensCssPath = join(root, "src", "styles", "tokens.css");
const bundleCssPath = join(root, "src", "vendor", "hive-ui", "bundle.css");
const bundleJsPath = join(root, "public", "vendor", "hive-ui", "bundle.js");

// Variáveis que o bundle.css do HiveUI consome via var(--x); se uma delas não
// existir em tokens.css, o componente renderiza sem cor/tipografia/espaçamento.
const REQUIRED_VARS = [
  "space-1",
  "space-2",
  "space-3",
  "space-4",
  "space-5",
  "radius-sm",
  "radius-md",
  "radius-lg",
  "shadow-sm",
  "shadow-md",
  "shadow-lg",
  "font-sans",
  "font-display",
  "font-mono",
  "bg",
  "surface",
  "surface-raised",
  "border",
  "border-strong",
  "ink",
  "ink-muted",
  "brand",
  "brand-hover",
  "brand-pressed",
  "on-brand",
  "brand-text",
  "brand-subtle",
  "focus-ring",
  "critical",
  "critical-subtle",
  "high",
  "high-subtle",
  "medium",
  "medium-subtle",
  "low",
  "low-subtle",
  "success",
  "success-subtle",
];

describe("tokens.css contract (KAN-65)", () => {
  test("build-tokens.mjs generates every variable bundle.css depends on", async () => {
    const proc = Bun.spawn(["node", "scripts/build-tokens.mjs"], {
      cwd: root,
      stdout: "pipe",
      stderr: "pipe",
    });
    const code = await proc.exited;
    expect(code).toBe(0);

    const css = readFileSync(tokensCssPath, "utf8");
    for (const name of REQUIRED_VARS) {
      expect(css).toContain(`--${name}:`);
    }
  });

  test("dark is the default theme and light is an explicit override (RN dark-first)", () => {
    const css = readFileSync(tokensCssPath, "utf8");
    const rootBlockEnd = css.indexOf("}");
    const rootBlock = css.slice(0, rootBlockEnd);
    // honey-500 é a cor da marca; no tema dark ela aparece tanto em --brand quanto em --high.
    expect(rootBlock).toContain("--brand: #F5871F");
    expect(css).toContain('[data-theme="light"]');
  });

  test("every typography group from design/tokens.json becomes a .hv-text-* utility class", () => {
    const css = readFileSync(tokensCssPath, "utf8");
    for (const name of [
      "h1",
      "h2",
      "h3",
      "body",
      "body-sm",
      "label",
      "caption",
      "code",
      "code-sm",
    ]) {
      expect(css).toContain(`.hv-text-${name} {`);
    }
  });

  test("bundle.css only references design tokens via var(), no stray literal colors", () => {
    const css = readFileSync(bundleCssPath, "utf8");
    // Cores hexadecimais cruas indicariam um valor que fugiu do tokens.json.
    expect(css).not.toMatch(/#[0-9a-fA-F]{3,6}\b/);
  });

  test("the vendored HiveUI bundle exposes every component the console screens need", () => {
    const js = readFileSync(bundleJsPath, "utf8");
    const header = js.match(/@ds-bundle: (\{.*\})/);
    expect(header).not.toBeNull();
    const meta = JSON.parse(header?.[1] ?? "{}");
    const names = (meta.components as { name: string }[])
      .map((c) => c.name)
      .sort();
    expect(names).toEqual(
      [
        "ActivityTimeline",
        "Alert",
        "ApprovalGate",
        "Badge",
        "Button",
        "Card",
        "CodeBlock",
        "FindingCard",
        "Input",
        "JobSteps",
        "RunLog",
      ].sort(),
    );
    expect(js).toContain("window.HiveUI = {");
    expect(js).toContain("maskSecret: maskSecret");
  });
});
