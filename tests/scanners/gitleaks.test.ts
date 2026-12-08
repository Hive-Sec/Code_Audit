import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  GitleaksError,
  type GitleaksRuntime,
  gitleaksArgs,
  normalizeGitleaks,
  runGitleaks,
} from "../../src/scanners/gitleaks";
import { FAKE_AWS_KEY_J7Q2, FAKE_GH_PAT_R2D9 } from "../helpers/fake-secrets";

const GH = FAKE_GH_PAT_R2D9;
const AWS = FAKE_AWS_KEY_J7Q2;

let tree: string;
let work: string;

const rt = (over: Partial<GitleaksRuntime> = {}): GitleaksRuntime => ({
  bin: "gitleaks",
  workDir: work,
  systemEnv: {
    PATH: process.env.PATH ?? "",
    SystemRoot: process.env.SystemRoot ?? "",
    TEMP: process.env.TEMP ?? "",
    TMP: process.env.TMP ?? "",
  },
  timeoutMs: 60000,
  ...over,
});

beforeEach(() => {
  tree = mkdtempSync(join(tmpdir(), "hive-gl-tree-"));
  work = mkdtempSync(join(tmpdir(), "hive-gl-work-"));
});
afterEach(() => {
  rmSync(tree, { recursive: true, force: true });
  rmSync(work, { recursive: true, force: true });
});

describe("gitleaksArgs", () => {
  test("fixed flags: full redaction, explicit config, no color or banner", () => {
    const a = gitleaksArgs("/t", "/c.toml", "/r.json", 5);
    expect(a[0]).toBe("dir");
    expect(a).toContain("--redact=100");
    expect(a[a.indexOf("--config") + 1]).toBe("/c.toml");
    expect(a[a.indexOf("--exit-code") + 1]).toBe("0");
    expect(a).toContain("--no-banner");
  });
});

describe("normalizeGitleaks", () => {
  const entry = (over: Record<string, unknown> = {}) => ({
    RuleID: "github-pat",
    Description: "d",
    StartLine: 1,
    EndLine: 1,
    StartColumn: 2,
    EndColumn: 9,
    Entropy: 4.5,
    File: "/t/a.txt",
    Secret: "REDACTED",
    Match: "REDACTED",
    ...over,
  });

  test("strips the root prefix and carries neither Secret nor Match", () => {
    const [f] = normalizeGitleaks([entry()], "/t");
    expect(f?.file).toBe("a.txt");
    expect(JSON.stringify(f)).not.toContain("Secret");
    expect(JSON.stringify(f)).not.toContain("Match");
  });

  test("fails closed if the secret comes unmasked", () => {
    expect(() => normalizeGitleaks([entry({ Secret: GH })], "/t")).toThrow(
      GitleaksError,
    );
    expect(() => normalizeGitleaks([entry({ Match: GH })], "/t")).toThrow(
      GitleaksError,
    );
  });

  test("accepts a Match with surrounding context as long as the secret is redacted", () => {
    const [f] = normalizeGitleaks(
      [entry({ Match: 'highEntropySecret = "REDACTED"' })],
      "/t",
    );
    expect(f?.ruleId).toBe("github-pat");
    // o marcador de redação não vaza para o Finding
    expect(JSON.stringify(f)).not.toContain("REDACTED");
  });

  test("a report that is not a list is refused", () => {
    expect(() => normalizeGitleaks({}, "/t")).toThrow(GitleaksError);
  });
});

// no CI o binário é instalado pelo workflow; localmente, sem ele, os testes são pulados
describe.skipIf(!Bun.which("gitleaks") && !process.env.CI)(
  "runGitleaks (real binary 8.30.1)",
  () => {
    test("finds secrets, masked, with a relative path", async () => {
      mkdirSync(join(tree, "src"));
      writeFileSync(join(tree, "src/a.txt"), `token = "${GH}"\nAWS=${AWS}\n`);
      const found = await runGitleaks(tree, rt());
      expect(found.map((f) => f.ruleId).sort()).toEqual([
        "aws-access-token",
        "github-pat",
      ]);
      expect(found.every((f) => f.file === "src/a.txt")).toBe(true);
      const json = JSON.stringify(found);
      expect(json).not.toContain(GH);
      expect(json).not.toContain(AWS);
    });

    test(".gitleaks.toml from the tree does not turn rules off", async () => {
      writeFileSync(join(tree, "a.txt"), `token = "${GH}"\n`);
      writeFileSync(
        join(tree, ".gitleaks.toml"),
        '[allowlist]\npaths=[".*"]\n',
      );
      const found = await runGitleaks(tree, rt());
      expect(found.length).toBe(1);
    });

    test("a clean tree returns an empty list and the work directory is cleaned", async () => {
      writeFileSync(join(tree, "a.txt"), "nada aqui\n");
      expect(await runGitleaks(tree, rt())).toEqual([]);
      const { readdirSync } = await import("node:fs");
      expect(readdirSync(work)).toEqual([]);
    });

    test("a missing or different-version binary is refused", async () => {
      await expect(
        runGitleaks(tree, rt({ bin: join(work, "nao-existe") })),
      ).rejects.toThrow();
    });
  },
);
