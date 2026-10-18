// Gera o SBOM (CycloneDX) e o inventário de licenças; sai com código 1 se algum componente reprovar.
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import {
  type LicensePolicy,
  SupplyChainError,
  type ThirdPartyComponent,
  buildInventory,
  toCycloneDx,
} from "../src/supply-chain/inventory";

const root = process.cwd();
const outDir = process.argv[2] ?? join(root, "sbom");

try {
  const lockText = readFileSync(join(root, "bun.lock"), "utf8");
  const policy = JSON.parse(
    readFileSync(join(root, "third-party/license-policy.json"), "utf8"),
  ) as LicensePolicy;
  const { components } = JSON.parse(
    readFileSync(join(root, "third-party/components.json"), "utf8"),
  ) as { components: ThirdPartyComponent[] };
  const pkg = JSON.parse(readFileSync(join(root, "package.json"), "utf8")) as {
    name: string;
    version: string;
  };

  const rows = buildInventory({
    root,
    lockText,
    thirdParty: components,
    policy,
  });
  mkdirSync(outDir, { recursive: true });
  writeFileSync(
    join(outDir, "inventory.json"),
    `${JSON.stringify(rows, null, 2)}\n`,
  );
  writeFileSync(
    join(outDir, "sbom.cdx.json"),
    `${JSON.stringify(
      toCycloneDx(rows, { ...pkg, timestamp: new Date().toISOString() }),
      null,
      2,
    )}\n`,
  );

  const bad = rows.filter((r) => !r.approved);
  console.log(
    `${rows.length} components, ${bad.length} not approved -> ${outDir}`,
  );
  for (const r of bad) {
    console.error(`FAIL ${r.component}@${r.version}: ${r.problems.join("; ")}`);
  }
  if (bad.length > 0) process.exit(1);
} catch (e) {
  console.error(e instanceof SupplyChainError ? e.message : e);
  process.exit(1);
}
