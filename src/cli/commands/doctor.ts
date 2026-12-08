import { ConfigError, loadConfig } from "../config";
import {
  type BinaryCheck,
  type CacheCheck,
  DISPLAY_NAME,
  checkBinary,
  checkCaches,
  resolveBinary,
} from "../doctor";
import { type Colors, clean, makeColors } from "../render/pretty";
import { SCANNERS } from "../types";
import { CLI_VERSION } from "../version";
import { type CliContext, EXIT_ERROR, EXIT_OK } from "./audit";

export interface DoctorOptions {
  config?: string;
  color?: boolean;
}

export interface DoctorDeps extends CliContext {
  /** Injetável para teste: detecção de binário fake. */
  resolveBinary?: typeof resolveBinary;
}

const pad = (s: string, n: number) => s + " ".repeat(Math.max(0, n - s.length));

export function renderDoctor(
  binaries: BinaryCheck[],
  caches: CacheCheck[],
  c: Colors,
): string {
  const mark = (ok: boolean) =>
    ok ? c.green("✔ ok  ") : c.bold(c.red("✖ fail"));
  const lines = [
    c.bold(c.cyan(`hive ${CLI_VERSION} — doctor`)),
    "",
    c.bold("  Scanners"),
    `  ${c.dim(`${pad("", 7)} ${pad("SCANNER", 12)} ${pad("EXPECTED", 9)} ${pad("FOUND", 9)} PATH`)}`,
  ];
  for (const b of binaries) {
    lines.push(
      `  ${mark(b.status === "ok")}  ${pad(DISPLAY_NAME[b.scanner], 12)} ${pad(b.expected, 9)} ${pad(b.found === null ? "-" : clean(b.found), 9)} ${c.cyan(clean(b.path ?? b.bin))}`,
    );
    if (b.status !== "ok") lines.push(`          ${c.red(clean(b.detail))}`);
  }
  lines.push("", c.bold("  Caches"));
  for (const k of caches) {
    lines.push(`  ${mark(k.ok)}  ${pad(k.name, 12)} ${c.cyan(clean(k.path))}`);
    if (!k.ok) lines.push(`          ${c.red(clean(k.detail))}`);
  }
  const failed =
    binaries.filter((b) => b.status !== "ok").length +
    caches.filter((k) => !k.ok).length;
  lines.push(
    "",
    failed === 0
      ? c.green("All prerequisites satisfied.")
      : c.bold(c.red(`${failed} problem${failed === 1 ? "" : "s"} found.`)),
  );
  return `${lines.join("\n")}\n`;
}

/** `hive doctor`: binários, versão esperada × encontrada e caches (§13, item 5). */
export async function runDoctor(
  opts: DoctorOptions,
  deps: DoctorDeps,
): Promise<number> {
  let config: ReturnType<typeof loadConfig>["config"];
  try {
    config = loadConfig(opts.config, deps.env, deps.cwd).config;
  } catch (e) {
    if (e instanceof ConfigError) {
      deps.stderr.write(`error: ${e.message}\n`);
      return EXIT_ERROR;
    }
    throw e;
  }
  const binaries = await Promise.all(
    SCANNERS.map((s) =>
      checkBinary(s, config, {
        env: deps.env,
        cwd: deps.cwd,
        resolveBinary: deps.resolveBinary,
      }),
    ),
  );
  const caches = checkCaches(config, deps.env);
  const color =
    opts.color !== false && !deps.env.NO_COLOR && deps.stdout.isTTY === true;
  deps.stdout.write(renderDoctor(binaries, caches, makeColors(color)));
  const ok =
    binaries.every((b) => b.status === "ok") && caches.every((k) => k.ok);
  return ok ? EXIT_OK : EXIT_ERROR;
}
