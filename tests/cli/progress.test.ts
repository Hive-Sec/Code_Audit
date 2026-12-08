import { describe, expect, test } from "bun:test";
import { Writable } from "node:stream";
import {
  silentProgress,
  spinnerFrame,
  ttyProgress,
} from "../../src/cli/progress";
import { makeColors } from "../../src/cli/render/pretty";
import { buffer } from "./fixtures";

describe("silentProgress", () => {
  test("only logs reach stderr", () => {
    const err = buffer(false);
    const p = silentProgress(err);
    p.begin(["check", "gitleaks"]);
    p.scannerStart("gitleaks", "8.30.1");
    p.scannerDone("gitleaks", "8.30.1", 3, 10);
    p.log("debug: x");
    p.stop();
    expect(err.text).toBe("debug: x\n");
  });
});

describe("spinnerFrame", () => {
  test("cycles through braille frames over time", () => {
    const frames = new Set(
      Array.from({ length: 10 }, (_, i) => spinnerFrame(i * 80)),
    );
    expect(frames.size).toBe(10);
    expect(spinnerFrame(0)).toBe("⠋");
  });
});

describe("ttyProgress", () => {
  test("renders global bar and settled scanner lines on a TTY stream", () => {
    let out = "";
    const stream = Object.assign(
      new Writable({
        write(chunk, _enc, cb) {
          out += chunk.toString();
          cb();
        },
      }),
      { isTTY: true, columns: 120 },
    );
    let t = 0;
    const p = ttyProgress(stream, makeColors(false), () => t);
    p.begin(["check", "gitleaks", "semgrep", "report"]);
    p.step("check");
    p.scannerStart("gitleaks", "8.30.1");
    t = 1200;
    p.scannerDone("gitleaks", "8.30.1", 3, 1200);
    p.scannerStart("semgrep", "1.183.0");
    p.scannerFail("semgrep", "Semgrep timed out");
    p.step("report");
    p.stop();
    expect(out).toContain("✔ gitleaks         8.30.1    3 findings   (1.2s)");
    expect(out).toContain("✖ semgrep          failed: Semgrep timed out");
    expect(out).toContain("4/4");
  });
});
