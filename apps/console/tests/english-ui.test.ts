import { describe, expect, test } from "bun:test";
import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { en } from "../src/i18n/en";
import { sampleFindings } from "../src/mock/findings-sample";
import { sampleCompletedJob, sampleRunningJob } from "../src/mock/job-sample";
import {
  CANONICAL_STEP_LABELS,
  STEP_STATUS_LABEL,
} from "../src/types/job-execution";
import {
  REPOSITORY_ERROR,
  REPOSITORY_STATE_LABEL,
  sampleRepositories,
} from "../src/utils/repositories";

// Heurística simples (não é detector de idioma): acentos típicos do português
// e palavras frequentes que não existem em inglês.
const PT_ACCENTS = /[ãõçáéíóúâêôàÃÕÇÁÉÍÓÚÂÊÔÀ]/;
const PT_WORDS =
  /\b(não|nao|para|etapa|etapas|senha|usuário|usuario|aguardando|concluído|concluido|varredura|análise|relatório|escopo|correção|execução|sair|entrar|início|repositório)\b/i;

function collectStrings(value: unknown, out: string[] = []): string[] {
  if (typeof value === "string") out.push(value);
  else if (typeof value === "function") out.push(String(value("x")));
  else if (Array.isArray(value)) for (const v of value) collectStrings(v, out);
  else if (value && typeof value === "object")
    for (const v of Object.values(value)) collectStrings(v, out);
  return out;
}

function portuguese(strings: string[]): string[] {
  return strings.filter((s) => PT_ACCENTS.test(s) || PT_WORDS.test(s));
}

describe("KAN-16: visible text is in English", () => {
  test("i18n/en.ts has no Portuguese text", () => {
    const strings = collectStrings(en);
    expect(strings.length).toBeGreaterThan(30);
    expect(portuguese(strings)).toEqual([]);
  });

  test("labels and sample data shown on screens have no Portuguese text", () => {
    const strings = collectStrings([
      STEP_STATUS_LABEL,
      CANONICAL_STEP_LABELS,
      sampleRunningJob,
      sampleCompletedJob,
      sampleFindings,
      sampleRepositories,
      REPOSITORY_STATE_LABEL,
      REPOSITORY_ERROR,
    ]);
    expect(portuguese(strings)).toEqual([]);
  });

  test("screen sources have no Portuguese outside comments", () => {
    const srcDir = join(import.meta.dir, "..", "src");
    const files = [
      "App.tsx",
      "main.tsx",
      "router.tsx",
      ...readdirSync(join(srcDir, "screens")).map((f) => join("screens", f)),
    ];
    const offenders: string[] = [];
    for (const file of files) {
      // Comentários continuam em pt-BR (AGENTS.md): removidos antes da checagem.
      const code = readFileSync(join(srcDir, file), "utf8")
        .replace(/\/\*[\s\S]*?\*\//g, "")
        .replace(/\/\/.*$/gm, "");
      const lines = code.split("\n");
      for (const line of portuguese(lines)) offenders.push(`${file}: ${line}`);
    }
    expect(offenders).toEqual([]);
  });

  test("navigation labels carry no ticket keys", () => {
    for (const s of collectStrings(en.nav)) {
      expect(s).not.toMatch(/KAN-\d+/);
    }
  });
});
