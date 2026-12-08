#!/usr/bin/env bun
import { Command, CommanderError, Option } from "commander";
import {
  type CliContext,
  EXIT_ERROR,
  EXIT_OK,
  runAudit,
} from "./commands/audit";
import type { AuditDeps } from "./commands/audit";
import { runDoctor } from "./commands/doctor";
import type { DoctorDeps } from "./commands/doctor";
import { FAIL_ON, FORMATS } from "./types";
import { CLI_VERSION } from "./version";

export type MainDeps = CliContext &
  Pick<AuditDeps, "runners" | "newId" | "progress"> &
  Pick<DoctorDeps, "resolveBinary">;

const collect = (value: string, prev: string[] = []) => [...prev, value];

/** Monta o parser; cada ação grava o exit code em `setCode`. */
export function buildProgram(
  deps: MainDeps,
  setCode: (n: number) => void,
): Command {
  const program = new Command()
    .name("hive")
    .description("HIVE Code Audit — local deterministic security scan")
    .option("--no-color", "disable colors even on a TTY")
    .option("--verbose", "debug logging (exact scanner commands, no secrets)")
    .helpOption("-h, --help", "display help")
    .showHelpAfterError()
    .exitOverride()
    .configureOutput({
      writeOut: (s) => deps.stdout.write(s),
      writeErr: (s) => deps.stderr.write(s),
    });

  program
    .command("audit")
    .description("run the scan on <path> and print the report")
    .argument("<path>", "directory to audit")
    .option(
      "--scanner <name>",
      "scanner to run: gitleaks, semgrep, trivy, osv (repeatable; default: all)",
      collect,
    )
    .addOption(
      new Option("--format <fmt>", "output format (default: pretty)").choices([
        ...FORMATS,
      ]),
    )
    .option("--output <file>", "write the report to a file instead of stdout")
    .addOption(
      new Option(
        "--fail-on <sev>",
        "exit 1 if a finding is at/above this severity (default: never)",
      ).choices([...FAIL_ON]),
    )
    .option("--config <file>", "configuration file (TOML)")
    .option("--jobs <n>", "scanners in parallel (default: 1)")
    .option("--quiet", "print only findings/errors; no progress or summary")
    .action(async (path: string, _opts, cmd: Command) => {
      const o = cmd.optsWithGlobals();
      setCode(
        await runAudit(
          {
            target: path,
            scanner: o.scanner,
            format: o.format,
            output: o.output,
            failOn: o.failOn,
            config: o.config,
            jobs: o.jobs,
            quiet: o.quiet === true,
            verbose: o.verbose === true,
            color: o.color !== false,
          },
          deps,
        ),
      );
    });

  program
    .command("doctor")
    .description("check prerequisites (binaries, pinned versions, caches)")
    .option("--config <file>", "configuration file (TOML)")
    .action(async (_opts, cmd: Command) => {
      const o = cmd.optsWithGlobals();
      setCode(
        await runDoctor({ config: o.config, color: o.color !== false }, deps),
      );
    });

  program
    .command("version")
    .description("print the CLI version")
    .action(() => {
      deps.stdout.write(`hive ${CLI_VERSION}\n`);
      setCode(EXIT_OK);
    });

  return program;
}

/**
 * Executa o CLI e devolve o exit code (§9). Erro de uso vira 2, nunca 1:
 * o 1 é reservado para achados acima do `--fail-on`.
 */
export async function main(argv: string[], deps: MainDeps): Promise<number> {
  let code = EXIT_OK;
  const program = buildProgram(deps, (n) => {
    code = n;
  });
  if (argv.length <= 2) {
    program.outputHelp({ error: true });
    return EXIT_ERROR;
  }
  try {
    await program.parseAsync(argv);
  } catch (e) {
    if (e instanceof CommanderError) {
      return e.code === "commander.helpDisplayed" ||
        e.code === "commander.help" ||
        e.code === "commander.version"
        ? EXIT_OK
        : EXIT_ERROR;
    }
    deps.stderr.write(`error: ${e instanceof Error ? e.message : String(e)}\n`);
    return EXIT_ERROR;
  }
  return code;
}

if (import.meta.main) {
  process.exitCode = await main(process.argv, {
    stdout: process.stdout,
    stderr: process.stderr,
    env: process.env,
    cwd: process.cwd(),
  });
}
