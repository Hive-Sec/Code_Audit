import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { GITLEAKS_VERSION } from "../../src/scanners/gitleaks";
import { OSV_VERSION } from "../../src/scanners/osv";
import { SEMGREP_VERSION } from "../../src/scanners/semgrep";
import { TRIVY_VERSION } from "../../src/scanners/trivy";
import {
  type LicensePolicy,
  SupplyChainError,
  type ThirdPartyComponent,
  buildInventory,
  isApproved,
  licenseOf,
  parseBunLock,
  toCycloneDx,
} from "../../src/supply-chain/inventory";

const policy: LicensePolicy = JSON.parse(
  await Bun.file("third-party/license-policy.json").text(),
);
const allowed = new Set(policy.allowed);

let root: string;

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), "hive-sc-"));
});
afterEach(() => rmSync(root, { recursive: true, force: true }));

const install = (dir: string, pj: Record<string, unknown>) => {
  mkdirSync(join(root, "node_modules", dir), { recursive: true });
  writeFileSync(
    join(root, "node_modules", dir, "package.json"),
    JSON.stringify(pj),
  );
};

const lock = (packages: Record<string, unknown>) =>
  `{\n  "lockfileVersion": 2,\n  "packages": ${JSON.stringify(packages)},\n}\n`;

const tp = (over: Partial<ThirdPartyComponent> = {}): ThirdPartyComponent => ({
  name: "tool",
  version: "1.0.0",
  kind: "scanner",
  license: "MIT",
  rules_license: null,
  origin: "https://example.test",
  approved: true,
  checked_at: "2026-10-18",
  ...over,
});

describe("isApproved", () => {
  test.each([
    ["MIT", true],
    ["MIT OR Apache-2.0", true],
    ["(MIT OR GPL-3.0)", true],
    ["MIT AND Apache-2.0", true],
    ["MIT AND GPL-3.0", false],
    ["LGPL-2.1-or-later", false],
    ["Semgrep-Rules-License-1.0", false],
    ["GPL-3.0", false],
    ["GPL-2.0 WITH Classpath-exception-2.0", false],
    ["SEE LICENSE IN LICENSE.txt", false],
    ["", false],
  ])("%s -> %p", (expr, ok) => {
    expect(isApproved(expr, allowed)).toBe(ok);
  });
});

describe("licenseOf", () => {
  test("handles string, object and legacy array formats", () => {
    expect(licenseOf({ license: "MIT" })).toBe("MIT");
    expect(licenseOf({ license: { type: "ISC" } })).toBe("ISC");
    expect(
      licenseOf({ licenses: [{ type: "MIT" }, { type: "Apache-2.0" }] }),
    ).toBe("MIT OR Apache-2.0");
    expect(licenseOf({})).toBeNull();
  });
});

describe("parseBunLock", () => {
  test("reads JSONC with trailing commas and scoped names", () => {
    const [p] = parseBunLock(
      lock({ "@a/b": ["@a/b@1.2.3", "", {}, "sha512-AAAA"] }),
    );
    expect(p).toMatchObject({ key: "@a/b", name: "@a/b", version: "1.2.3" });
  });

  test("a missing or invalid lockfile is refused", () => {
    expect(() => parseBunLock("not json")).toThrow(SupplyChainError);
    expect(() => parseBunLock("{}")).toThrow(SupplyChainError);
  });
});

describe("buildInventory", () => {
  test("lists license, origin and hash of each dependency", () => {
    install("left-pad", { license: "MIT" });
    const rows = buildInventory({
      root,
      lockText: lock({
        "left-pad": [
          "left-pad@1.0.0",
          "",
          {},
          `sha512-${Buffer.from("x").toString("base64")}`,
        ],
      }),
      thirdParty: [],
      policy,
    });
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({
      component: "left-pad",
      version: "1.0.0",
      license: "MIT",
      origin: "https://registry.npmjs.org",
      approved: true,
      purl: "pkg:npm/left-pad@1.0.0",
      integrity: { alg: "SHA-512", hex: "78" },
    });
  });

  test("an incompatible license is not approved, with a clear reason", () => {
    install("bad", { license: "AGPL-3.0" });
    const [r] = buildInventory({
      root,
      lockText: lock({ bad: ["bad@1.0.0", ""] }),
      thirdParty: [],
      policy,
    });
    expect(r?.approved).toBe(false);
    expect(r?.problems.join(" ")).toContain("denied");
  });

  test("a dependency without a license is not approved", () => {
    install("nolic", {});
    const [r] = buildInventory({
      root,
      lockText: lock({ nolic: ["nolic@1.0.0", ""] }),
      thirdParty: [],
      policy,
    });
    expect(r?.approved).toBe(false);
    expect(r?.problems).toContain("license not found");
  });

  test("a platform variant not installed inherits the license of the declaring parent", () => {
    install("parent", { license: "MIT OR Apache-2.0" });
    const rows = buildInventory({
      root,
      lockText: lock({
        parent: [
          "parent@1.0.0",
          "",
          { optionalDependencies: { "parent-linux": "1.0.0" } },
        ],
        "parent-linux": ["parent-linux@1.0.0", ""],
      }),
      thirdParty: [],
      policy,
    });
    const v = rows.find((r) => r.component === "parent-linux");
    expect(v?.approved).toBe(true);
    expect(v?.license_source).toBe("inherited from parent");
  });

  test("a package that is not installed and has no declaring parent is not approved", () => {
    const [r] = buildInventory({
      root,
      lockText: lock({ ghost: ["ghost@1.0.0", ""] }),
      thirdParty: [],
      policy,
    });
    expect(r?.approved).toBe(false);
  });

  test("nested dependencies are read from the nested directory", () => {
    install("a", { license: "MIT" });
    install("a/node_modules/b", { license: "ISC" });
    const rows = buildInventory({
      root,
      lockText: lock({ a: ["a@1.0.0", ""], "a/b": ["b@2.0.0", ""] }),
      thirdParty: [],
      policy,
    });
    expect(rows.find((r) => r.component === "b")?.license).toBe("ISC");
  });

  test("third-party components: rules license is read separately and can fail", () => {
    const rows = buildInventory({
      root,
      lockText: lock({}),
      thirdParty: [
        tp({
          name: "engine",
          license: "MIT",
          rules_license: "Semgrep-Rules-License-1.0",
        }),
        tp({ name: "ok", rules_license: "Apache-2.0" }),
        tp({ name: "pending", approved: false }),
      ],
      policy,
    });
    const by = (n: string) => rows.find((r) => r.component === n);
    expect(by("engine")?.approved).toBe(false);
    expect(by("ok")?.approved).toBe(true);
    expect(by("pending")?.problems).toContain("not approved");
  });

  test("a third-party skill must be pinned by commit", () => {
    const rows = buildInventory({
      root,
      lockText: lock({}),
      thirdParty: [
        tp({ name: "s1", kind: "skill" }),
        tp({ name: "s2", kind: "skill", commit: "a".repeat(40) }),
      ],
      policy,
    });
    expect(rows.find((r) => r.component === "s1")?.approved).toBe(false);
    expect(rows.find((r) => r.component === "s2")?.approved).toBe(true);
  });
});

describe("toCycloneDx", () => {
  test("produces a CycloneDX 1.5 BOM with the same components", () => {
    install("left-pad", { license: "MIT" });
    const rows = buildInventory({
      root,
      lockText: lock({ "left-pad": ["left-pad@1.0.0", ""] }),
      thirdParty: [tp()],
      policy,
    });
    const bom = toCycloneDx(rows, { name: "x", version: "1", timestamp: "t" });
    expect(bom.bomFormat).toBe("CycloneDX");
    expect(bom.specVersion).toBe("1.5");
    expect(bom.components.map((c) => c.name).sort()).toEqual([
      "left-pad",
      "tool",
    ]);
  });
});

describe("repository manifests", () => {
  const manifest = JSON.parse(
    require("node:fs").readFileSync("third-party/components.json", "utf8"),
  ) as { components: ThirdPartyComponent[] };

  test("scanner versions in the manifest match the pinned versions in code", () => {
    const v = (n: string) =>
      manifest.components.find((c) => c.name === n)?.version;
    expect(v("gitleaks")).toBe(GITLEAKS_VERSION);
    expect(v("trivy")).toBe(TRIVY_VERSION);
    expect(v("osv-scanner")).toBe(OSV_VERSION);
    expect(v("semgrep")).toBe(SEMGREP_VERSION);
  });

  test("Semgrep approval is limited to the engine, not its rules or other components", () => {
    const rows = buildInventory({
      root: process.cwd(),
      lockText: require("node:fs").readFileSync("bun.lock", "utf8"),
      thirdParty: [
        {
          name: "semgrep",
          version: "1.183.0",
          kind: "scanner",
          license: "LGPL-2.1-or-later",
          rules_license: "Semgrep-Rules-License-1.0",
          origin: "https://pypi.org/project/semgrep/1.183.0/",
          approved: true,
          checked_at: "2026-11-01",
        },
        {
          name: "other-lgpl-tool",
          version: "1.183.0",
          kind: "scanner",
          license: "LGPL-2.1-or-later",
          rules_license: null,
          origin: "local test fixture",
          approved: true,
          checked_at: "2026-11-01",
        },
      ],
      policy,
    });
    const semgrep = rows.find((row) => row.component === "semgrep");
    const other = rows.find((row) => row.component === "other-lgpl-tool");
    expect(semgrep?.approved).toBe(false);
    expect(semgrep?.problems.join(" ")).toContain("Semgrep Rules License");
    expect(other?.approved).toBe(false);
    expect(other?.problems.join(" ")).toContain("not approved");
  });

  test("the real inventory of the repository passes the policy", () => {
    const rows = buildInventory({
      root: process.cwd(),
      lockText: require("node:fs").readFileSync("bun.lock", "utf8"),
      thirdParty: manifest.components,
      policy,
    });
    expect(rows.filter((r) => !r.approved)).toEqual([]);
    const names = rows.map((r) => r.component);
    for (const must of [
      "@earendil-works/pi-coding-agent",
      "gitleaks",
      "trivy",
      "osv-scanner",
      "semgrep",
    ]) {
      expect(names).toContain(must);
    }
  });
});
