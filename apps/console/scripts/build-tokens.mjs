// Gera src/styles/tokens.css a partir de design/tokens.json (fonte da verdade do
// design system HIVE). Roda antes de dev/build/test; o CSS gerado não é versionado.
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const tokensPath = join(here, "..", "design", "tokens.json");
const outPath = join(here, "..", "src", "styles", "tokens.css");

const tokens = JSON.parse(readFileSync(tokensPath, "utf8"));

const themes = tokens.color.themes.map((t) => t.id);
const primaryTheme = themes[0];
const colorTokens = tokens.color.tokens;
const byName = new Map(colorTokens.map((t) => [t.name, t]));

function rawValue(name, theme) {
  const token = byName.get(name);
  if (!token) throw new Error(`token de cor ausente: ${name}`);
  const value = token.value;
  if (typeof value === "string") return value;
  return value[theme] ?? value[primaryTheme];
}

// Resolve alias "{outro-token}" recursivamente até achar um valor literal (RF-IA-09 n/a; regra do design system).
function resolveColor(name, theme, seen = new Set()) {
  if (seen.has(name)) throw new Error(`alias cíclico em ${name}`);
  seen.add(name);
  const raw = rawValue(name, theme);
  const alias = /^\{(.+)\}$/.exec(raw);
  return alias ? resolveColor(alias[1], theme, seen) : raw;
}

function colorBlock(theme) {
  return colorTokens
    .map((t) => `  --${t.name}: ${resolveColor(t.name, theme)};`)
    .join("\n");
}

function shadowBlock(theme) {
  return tokens.shadow.tokens
    .map((t) => {
      const v =
        typeof t.value === "string"
          ? t.value
          : (t.value[theme] ?? t.value[primaryTheme]);
      return `  --${t.name}: ${v};`;
    })
    .join("\n");
}

const spacingBlock = tokens.spacing.tokens
  .map((t) => `  --${t.name}: ${t.value};`)
  .join("\n");
const radiusBlock = tokens.radius.tokens
  .map((t) => `  --${t.name}: ${t.value};`)
  .join("\n");
const fontBlock = Object.entries(tokens.type.families)
  .map(([key, value]) => `  --font-${key}: ${value};`)
  .join("\n");

const typeClasses = tokens.type.groups
  .flatMap((group) =>
    group.styles.map((style) => {
      const decls = [
        `font-family: var(--font-${group.family})`,
        `font-size: ${style.fontSize}`,
        `line-height: ${style.lineHeight}`,
        `font-weight: ${style.fontWeight}`,
      ];
      if (style.letterSpacing)
        decls.push(`letter-spacing: ${style.letterSpacing}`);
      return `.hv-text-${style.name} {\n  ${decls.join(";\n  ")};\n}`;
    }),
  )
  .join("\n\n");

const lightOverrides = themes
  .slice(1)
  .map(
    (theme) =>
      `:root[data-theme="${theme}"] {\n${colorBlock(theme)}\n${shadowBlock(theme)}\n}`,
  )
  .join("\n\n");

const css = `/* GERADO por scripts/build-tokens.mjs a partir de design/tokens.json. Não editar à mão (KAN-65). */

:root {
${colorBlock(primaryTheme)}
${spacingBlock}
${radiusBlock}
${shadowBlock(primaryTheme)}
${fontBlock}
}

${lightOverrides}

${typeClasses}
`;

mkdirSync(dirname(outPath), { recursive: true });
writeFileSync(outPath, css);
console.log(`tokens.css gerado em ${outPath}`);
