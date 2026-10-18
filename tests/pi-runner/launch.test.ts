import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { existsSync, mkdirSync, mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  PROXY_PROVIDER,
  type PiJob,
  type PiRuntime,
  buildInvocation,
  prepareSandbox,
} from "../../src/pi-runner/launch";

let tree: string;
let base: string;
let dirs: ReturnType<typeof prepareSandbox> | undefined;

const job = (over: Partial<PiJob> = {}): PiJob => ({
  mode: "scan",
  treeRoot: tree,
  prompt: "review",
  systemPrompt: "SYSTEM",
  skills: [],
  model: "m1",
  proxyUrl: "http://127.0.0.1:18081/v1",
  extensionEntry: "/pkg/entry.ts",
  jobConfigPath: "/jobs/1.json",
  ...over,
});

const rt = (over: Partial<PiRuntime> = {}): PiRuntime => ({
  piBin: "/pkg/pi",
  sandboxBase: base,
  systemEnv: { PATH: "/usr/bin" },
  ...over,
});

const toolsOf = (cmd: string[]) =>
  (cmd[cmd.indexOf("--tools") + 1] ?? "").split(",");

beforeEach(() => {
  tree = mkdtempSync(join(tmpdir(), "hive-tree-"));
  base = mkdtempSync(join(tmpdir(), "hive-sbx-"));
});
afterEach(() => {
  dirs?.cleanup();
  dirs = undefined;
});

describe("prepareSandbox", () => {
  test("creates an empty cwd outside the tree, with models.json for the proxy", () => {
    dirs = prepareSandbox(job(), rt());
    expect(dirs.workDir.startsWith(tree)).toBe(false);
    expect(existsSync(dirs.workDir)).toBe(true);
    const models = JSON.parse(
      readFileSync(join(dirs.agentDir, "models.json"), "utf8"),
    );
    expect(models.providers[PROXY_PROVIDER].baseUrl).toBe(
      "http://127.0.0.1:18081/v1",
    );
    expect(models.providers[PROXY_PROVIDER].apiKey).toBe(
      "dummy-not-a-real-key",
    );
  });

  test("cleanup removes everything", () => {
    dirs = prepareSandbox(job(), rt());
    const { workDir } = dirs;
    dirs.cleanup();
    expect(existsSync(workDir)).toBe(false);
  });

  test("refuses a sandboxBase inside the tree or containing the tree", () => {
    const inner = join(tree, "sbx");
    mkdirSync(inner);
    expect(() => prepareSandbox(job(), rt({ sandboxBase: inner }))).toThrow();
    expect(() => prepareSandbox(job({ treeRoot: base }), rt())).toThrow();
  });
});

describe("buildInvocation", () => {
  test("M-20 isolation flags", () => {
    dirs = prepareSandbox(job(), rt());
    const { cmd } = buildInvocation(job(), rt(), dirs);
    for (const f of [
      "--no-session",
      "--no-extensions",
      "--no-skills",
      "--no-context-files",
      "--no-prompt-templates",
      "--no-mcp",
      "--no-approve",
      "--offline",
    ]) {
      expect(cmd).toContain(f);
    }
    expect(cmd[cmd.indexOf("-e") + 1]).toBe("/pkg/entry.ts");
    expect(cmd.slice(-2)).toEqual(["--", "review"]);
  });

  test("tools = exactly the mode allowlist", () => {
    dirs = prepareSandbox(job(), rt());
    const scan = toolsOf(buildInvocation(job(), rt(), dirs).cmd);
    expect(scan).not.toContain("bash");
    expect(scan).not.toContain("write");
    expect(scan).not.toContain("edit");
    expect(scan).toContain("finding_record");
    const fix = toolsOf(buildInvocation(job({ mode: "fix" }), rt(), dirs).cmd);
    expect(fix).toContain("edit");
    expect(fix).not.toContain("write");
  });

  test("skills only by explicit path from the worker", () => {
    dirs = prepareSandbox(job(), rt());
    const { cmd } = buildInvocation(
      job({ skills: ["/pkg/skills/a"] }),
      rt(),
      dirs,
    );
    expect(cmd[cmd.indexOf("--skill") + 1]).toBe("/pkg/skills/a");
  });

  test("environment built from scratch: process keys do not reach Pi", () => {
    process.env.DEEPSEEK_API_KEY = "sk-secret";
    process.env.GITHUB_TOKEN = "ghp_secret";
    try {
      dirs = prepareSandbox(job(), rt());
      const { env } = buildInvocation(job(), rt(), dirs);
      expect(JSON.stringify(env)).not.toContain("secret");
      expect(env.DEEPSEEK_API_KEY).toBeUndefined();
      expect(env.PI_OFFLINE).toBe("1");
      expect(env.HOME).toBe(dirs.homeDir);
    } finally {
      Reflect.deleteProperty(process.env, "DEEPSEEK_API_KEY");
      Reflect.deleteProperty(process.env, "GITHUB_TOKEN");
    }
  });

  test("refuses a sensitive variable coming from systemEnv", () => {
    dirs = prepareSandbox(job(), rt());
    expect(() =>
      buildInvocation(
        job(),
        rt({ systemEnv: { OPENAI_API_KEY: "x" } }),
        dirs as never,
      ),
    ).toThrow();
  });

  test("cwd is the work directory, outside the tree", () => {
    dirs = prepareSandbox(job(), rt());
    const inv = buildInvocation(job(), rt(), dirs);
    expect(inv.cwd).toBe(dirs.workDir);
    expect(inv.cwd.startsWith(tree)).toBe(false);
  });
});
