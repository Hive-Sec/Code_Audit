import { beforeEach, describe, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { type RefusalCode, ToolRefusal } from "../../src/hive-scanners/errors";
import {
  checkFileExclusion,
  isExcludedFromReview,
  isGeneratedPath,
  isLockfilePath,
  isMinifiedPath,
  isTestPath,
  isVendorPath,
} from "../../src/hive-scanners/exclusions";
import {
  type GuardConfig,
  guardToolCall,
  redactCredentialLines,
} from "../../src/hive-scanners/guard";
import { resolveInScope } from "../../src/hive-scanners/scope";

describe("exclusions pattern detection (KAN-93, RF-IA-06, P-07)", () => {
  test("identifies test directories and files", () => {
    // Diretórios de teste
    expect(isTestPath("tests/auth.test.ts")).toBe(true);
    expect(isTestPath("test/unit.ts")).toBe(true);
    expect(isTestPath("__tests__/component.jsx")).toBe(true);
    expect(isTestPath("src/tests/helper.ts")).toBe(true);
    expect(isTestPath("cypress/e2e/login.cy.ts")).toBe(true);
    expect(isTestPath("fixtures/payload.json")).toBe(true);
    expect(isTestPath("testdata/mock.xml")).toBe(true);

    // Padrões de nomes de arquivos de teste
    expect(isTestPath("src/auth.test.ts")).toBe(true);
    expect(isTestPath("src/auth.spec.js")).toBe(true);
    expect(isTestPath("services/test_user.py")).toBe(true);
    expect(isTestPath("services/user_test.py")).toBe(true);
    expect(isTestPath("pkg/server_test.go")).toBe(true);
    expect(isTestPath("src/UserTest.java")).toBe(true);
    expect(isTestPath("src/UserTestCase.java")).toBe(true);
    expect(isTestPath("tests/user_test.rs")).toBe(true);

    // Arquivos legítimos não são considerados testes
    expect(isTestPath("src/auth.ts")).toBe(false);
    expect(isTestPath("src/controller.py")).toBe(false);
    expect(isTestPath("testing/utils.ts")).toBe(true);
  });

  test("identifies third-party vendor code", () => {
    expect(isVendorPath("node_modules/express/index.js")).toBe(true);
    expect(isVendorPath("vendor/autoload.php")).toBe(true);
    expect(isVendorPath("third-party/sdk/client.go")).toBe(true);
    expect(isVendorPath("third_party/lib/core.c")).toBe(true);
    expect(isVendorPath("bower_components/jquery/jquery.js")).toBe(true);
    expect(isVendorPath(".venv/lib/python3.11/site-packages/flask.py")).toBe(
      true,
    );
    expect(isVendorPath("venv/bin/activate")).toBe(true);
    expect(isVendorPath("Pods/Firebase/Firebase.h")).toBe(true);

    expect(isVendorPath("src/app.ts")).toBe(false);
    expect(isVendorPath("lib/my-vendor-service.ts")).toBe(false);
  });

  test("identifies lockfiles", () => {
    expect(isLockfilePath("package-lock.json")).toBe(true);
    expect(isLockfilePath("frontend/package-lock.json")).toBe(true);
    expect(isLockfilePath("bun.lock")).toBe(true);
    expect(isLockfilePath("bun.lockb")).toBe(true);
    expect(isLockfilePath("yarn.lock")).toBe(true);
    expect(isLockfilePath("pnpm-lock.yaml")).toBe(true);
    expect(isLockfilePath("Cargo.lock")).toBe(true);
    expect(isLockfilePath("Gemfile.lock")).toBe(true);
    expect(isLockfilePath("poetry.lock")).toBe(true);
    expect(isLockfilePath("composer.lock")).toBe(true);
    expect(isLockfilePath("go.sum")).toBe(true);

    expect(isLockfilePath("package.json")).toBe(false);
    expect(isLockfilePath("Cargo.toml")).toBe(false);
    expect(isLockfilePath("composer.json")).toBe(false);
  });

  test("identifies generated files and build artifacts", () => {
    expect(isGeneratedPath("dist/index.js")).toBe(true);
    expect(isGeneratedPath("build/static/js/main.js")).toBe(true);
    expect(isGeneratedPath("out/bundle.js")).toBe(true);
    expect(isGeneratedPath("target/debug/app")).toBe(true);
    expect(isGeneratedPath(".next/server/pages.js")).toBe(true);
    expect(isGeneratedPath(".nuxt/dist/server.js")).toBe(true);
    expect(isGeneratedPath("coverage/lcov.info")).toBe(true);

    expect(isGeneratedPath("src/api.generated.ts")).toBe(true);
    expect(isGeneratedPath("src/schema.gen.ts")).toBe(true);
    expect(isGeneratedPath("lib/model.g.dart")).toBe(true);
    expect(isGeneratedPath("proto/service.pb.go")).toBe(true);
    expect(isGeneratedPath("proto/service_pb2.py")).toBe(true);

    expect(isGeneratedPath("src/api.ts")).toBe(false);
  });

  test("identifies minified code, bundles, and source maps", () => {
    expect(isMinifiedPath("public/bundle.min.js")).toBe(true);
    expect(isMinifiedPath("assets/style.min.css")).toBe(true);
    expect(isMinifiedPath("dist/app.bundle.js")).toBe(true);
    expect(isMinifiedPath("dist/0.chunk.js")).toBe(true);
    expect(isMinifiedPath("dist/main.js.map")).toBe(true);
    expect(isMinifiedPath("dist/main.css.map")).toBe(true);

    expect(isMinifiedPath("src/index.js")).toBe(false);
    expect(isMinifiedPath("styles/global.css")).toBe(false);
  });

  test("checkFileExclusion returns reason and description", () => {
    const testCheck = checkFileExclusion("tests/login.test.ts");
    expect(testCheck.excluded).toBe(true);
    expect(testCheck.reason).toBe("test");

    const vendorCheck = checkFileExclusion("node_modules/axios/index.js");
    expect(vendorCheck.excluded).toBe(true);
    expect(vendorCheck.reason).toBe("vendor");

    const lockCheck = checkFileExclusion("package-lock.json");
    expect(lockCheck.excluded).toBe(true);
    expect(lockCheck.reason).toBe("lockfile");

    const genCheck = checkFileExclusion("dist/app.js");
    expect(genCheck.excluded).toBe(true);
    expect(genCheck.reason).toBe("generated");

    const minCheck = checkFileExclusion("app.min.js");
    expect(minCheck.excluded).toBe(true);
    expect(minCheck.reason).toBe("minified");

    const okCheck = checkFileExclusion("src/controller.ts");
    expect(okCheck.excluded).toBe(false);
    expect(isExcludedFromReview("src/controller.ts")).toBe(false);
  });
});

describe("scope resolution with exclusions (KAN-93)", () => {
  let root: string;

  beforeEach(() => {
    root = mkdtempSync(join(tmpdir(), "hive-exclusions-tree-"));
    mkdirSync(join(root, "src"));
    mkdirSync(join(root, "tests"));
    mkdirSync(join(root, "node_modules"));
    mkdirSync(join(root, "dist"));

    writeFileSync(join(root, "src/index.ts"), "console.log(1);\n");
    writeFileSync(join(root, "tests/index.test.ts"), "test(1);\n");
    writeFileSync(join(root, "src/index.test.ts"), "test(2);\n");
    writeFileSync(join(root, "node_modules/lib.js"), "module.exports={};\n");
    writeFileSync(join(root, "package-lock.json"), '{"lockfileVersion": 3}\n');
    writeFileSync(join(root, "dist/index.js"), "bundled();\n");
    writeFileSync(join(root, "src/app.min.js"), "var a=1;\n");
  });

  const blocked = (fn: () => void, code: RefusalCode) => {
    let err: unknown;
    try {
      fn();
    } catch (e) {
      err = e;
    }
    expect(err).toBeInstanceOf(ToolRefusal);
    expect((err as ToolRefusal).code).toBe(code);
  };

  test("allows legitimate application code", () => {
    const resolved = resolveInScope(
      { root, include: [] },
      "src/index.ts",
      "file",
    );
    expect(resolved).toContain("index.ts");
  });

  test("refuses test files and directories with excluded_file refusal", () => {
    blocked(
      () =>
        resolveInScope({ root, include: [] }, "tests/index.test.ts", "file"),
      "excluded_file",
    );
    blocked(
      () => resolveInScope({ root, include: [] }, "src/index.test.ts", "file"),
      "excluded_file",
    );
    blocked(
      () => resolveInScope({ root, include: [] }, "tests", "dir"),
      "excluded_file",
    );
  });

  test("refuses third-party vendor directories and files", () => {
    blocked(
      () =>
        resolveInScope({ root, include: [] }, "node_modules/lib.js", "file"),
      "excluded_file",
    );
    blocked(
      () => resolveInScope({ root, include: [] }, "node_modules", "dir"),
      "excluded_file",
    );
  });

  test("refuses lockfiles", () => {
    blocked(
      () => resolveInScope({ root, include: [] }, "package-lock.json", "file"),
      "excluded_file",
    );
  });

  test("refuses generated code and build output", () => {
    blocked(
      () => resolveInScope({ root, include: [] }, "dist/index.js", "file"),
      "excluded_file",
    );
    blocked(
      () => resolveInScope({ root, include: [] }, "dist", "dir"),
      "excluded_file",
    );
  });

  test("refuses minified files", () => {
    blocked(
      () => resolveInScope({ root, include: [] }, "src/app.min.js", "file"),
      "excluded_file",
    );
  });

  test("guardToolCall blocks reading excluded files", () => {
    const cfg: GuardConfig = {
      mode: "scan",
      scope: { root, include: [] },
      audit: () => {},
    };

    blocked(
      () => guardToolCall(cfg, "read", { path: "package-lock.json" }),
      "excluded_file",
    );
    blocked(
      () => guardToolCall(cfg, "read", { path: "tests/index.test.ts" }),
      "excluded_file",
    );
    blocked(
      () => guardToolCall(cfg, "read", { path: "node_modules/lib.js" }),
      "excluded_file",
    );
  });

  test("redactCredentialLines omits excluded files in tool output", () => {
    const rawOutput = [
      "src/index.ts:1: valid code",
      "tests/index.test.ts:2: test code",
      "node_modules/pkg/index.js:5: third party",
      "package-lock.json:1: lock",
      "dist/app.js:10: compiled",
      "src/app.min.js:1: minified",
    ].join("\n");

    const cleaned = redactCredentialLines(rawOutput);
    expect(cleaned).toContain("src/index.ts:1: valid code");
    expect(cleaned).not.toContain("tests/index.test.ts");
    expect(cleaned).not.toContain("node_modules");
    expect(cleaned).not.toContain("package-lock.json");
    expect(cleaned).not.toContain("dist/app.js");
    expect(cleaned).not.toContain("src/app.min.js");
    expect(cleaned).toContain("5 line(s) omitted");
  });
});
