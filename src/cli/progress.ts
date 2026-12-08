import { MultiBar, type SingleBar } from "cli-progress";
import { spinners } from "ora";
import { type Colors, scannerLine } from "./render/pretty";
import type { OutStream, ScannerName } from "./types";

/**
 * Progresso em duas camadas (§6.3): barra global por passo e uma linha com
 * spinner por scanner ativo. Fora de TTY tudo vira no-op, exceto `log`.
 */
export interface Progress {
  /** Passos da execução, ex.: check → gitleaks → … → report. */
  begin(steps: string[]): void;
  /** Conclui um passo que não é scanner (check, normalize, report). */
  step(name: string): void;
  scannerStart(scanner: ScannerName, version: string): void;
  scannerDone(
    scanner: ScannerName,
    version: string,
    findings: number,
    ms: number,
  ): void;
  scannerFail(scanner: ScannerName, message: string): void;
  /** Linha de diagnóstico (verbose/erros) acima da área viva. */
  log(line: string): void;
  stop(): void;
}

/** Sem TTY: nenhum código ANSI, nenhum redesenho; só os logs vão ao stream de erro. */
export function silentProgress(stderr: OutStream): Progress {
  return {
    begin() {},
    step() {},
    scannerStart() {},
    scannerDone() {},
    scannerFail() {},
    log(line) {
      stderr.write(`${line}\n`);
    },
    stop() {},
  };
}

const SPINNER = spinners.dots;

/** Frame do spinner derivado do relógio: o redesenho da barra anima sozinho. */
export function spinnerFrame(nowMs: number): string {
  const frames = SPINNER.frames;
  return frames[Math.floor(nowMs / SPINNER.interval) % frames.length] ?? "";
}

/** Versão TTY: `cli-progress` controla a área viva; frames vêm do `ora`. */
export function ttyProgress(
  stream: NodeJS.WritableStream & { isTTY?: boolean },
  c: Colors,
  now: () => number = Date.now,
): Progress {
  let total = 0;
  let done = 0;
  let current = "check";
  const multi = new MultiBar({
    stream,
    hideCursor: true,
    clearOnComplete: false,
    stopOnComplete: false,
    linewrap: false,
    fps: 12,
    barsize: 28,
    barCompleteChar: "█",
    barIncompleteChar: "░",
    format: (opts, params) => {
      const size = opts.barsize ?? 28;
      const filled = Math.round(params.progress * size);
      const bar =
        (opts.barCompleteString ?? "").slice(0, filled) +
        (opts.barIncompleteString ?? "").slice(0, size - filled);
      return `  ${c.cyan(bar)} ${c.dim(`${params.value}/${params.total}`)} ${current}`;
    },
  });
  let global: SingleBar | null = null;
  const running = new Map<ScannerName, SingleBar>();

  const advance = (name: string) => {
    done += 1;
    current = done >= total ? c.green("done") : c.dim(`after ${name}`);
    global?.update(done);
  };

  const settle = (scanner: ScannerName, line: string) => {
    const bar = running.get(scanner);
    if (bar) multi.remove(bar);
    running.delete(scanner);
    multi.log(`${line}\n`);
    advance(scanner);
  };

  return {
    begin(steps) {
      total = steps.length;
      current = steps[0] ?? "";
      global = multi.create(total, 0);
    },
    step(name) {
      advance(name);
    },
    scannerStart(scanner, version) {
      const started = now();
      current = scanner;
      const bar = multi.create(
        1,
        0,
        {},
        {
          format: () =>
            scannerLine(c, scanner, version, {
              kind: "running",
              frame: spinnerFrame(now()),
              elapsedMs: now() - started,
            }),
        },
      );
      running.set(scanner, bar);
    },
    scannerDone(scanner, version, findings, ms) {
      settle(
        scanner,
        scannerLine(c, scanner, version, {
          kind: "done",
          findings,
          elapsedMs: ms,
        }),
      );
    },
    scannerFail(scanner, message) {
      settle(scanner, scannerLine(c, scanner, "", { kind: "failed", message }));
    },
    log(line) {
      multi.log(`${line}\n`);
    },
    stop() {
      // o stop() do cli-progress não esvazia o buffer de log: força um redesenho antes
      multi.update();
      multi.stop();
    },
  };
}
