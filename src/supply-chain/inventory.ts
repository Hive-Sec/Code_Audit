import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";

export interface LicensePolicy {
  /** Identificadores SPDX aprovados. */
  allowed: string[];
  /** Licenças proibidas, com motivo: dão uma mensagem mais clara que "não aprovada". */
  denied: { id: string; reason: string }[];
  /** Aprovações jurídicas restritas a um componente, versão e licença exatos. */
  component_approvals?: { name: string; version: string; license: string }[];
}

export type ComponentKind = "npm" | "scanner" | "runtime" | "rules" | "skill";

/** Componente fora do npm, mantido à mão em `third-party/components.json`. */
export interface ThirdPartyComponent {
  name: string;
  version: string;
  kind: Exclude<ComponentKind, "npm">;
  license: string;
  /** Licença das regras, lida em separado da licença do motor (RS-07). */
  rules_license: string | null;
  origin: string;
  approved: boolean;
  /** Data da última conferência de licença (AAAA-MM-DD). */
  checked_at: string;
  /** Skill de terceiros é fixada por commit. */
  commit?: string;
}

export interface InventoryRow {
  component: string;
  version: string;
  kind: ComponentKind;
  license: string;
  rules_license: string | null;
  origin: string;
  approved: boolean;
  checked_at: string | null;
  /** De onde veio a licença: o próprio pacote ou herdada do pacote que o declara como opcional. */
  license_source: string;
  integrity?: { alg: "SHA-512"; hex: string };
  purl?: string;
  /** Motivos de reprovação; vazio quando aprovado. */
  problems: string[];
}

export class SupplyChainError extends Error {}

type Tuple = [string, string, Record<string, unknown>?, string?];

interface LockPackage {
  key: string;
  name: string;
  version: string;
  registry: string;
  optionalDependencies: string[];
  integrity: string | null;
}

/** Lê o `bun.lock` (JSONC). O lockfile é obrigatório. */
export function parseBunLock(text: string): LockPackage[] {
  let doc: unknown;
  try {
    doc = Bun.JSONC.parse(text);
  } catch {
    throw new SupplyChainError("bun.lock unreadable");
  }
  const pkgs = (doc as { packages?: Record<string, Tuple> }).packages;
  if (typeof pkgs !== "object" || pkgs === null) {
    throw new SupplyChainError("bun.lock has no packages");
  }
  return Object.entries(pkgs).map(([key, t]) => {
    const id = String(t[0]);
    const at = id.lastIndexOf("@");
    const meta = (t[2] ?? {}) as {
      optionalDependencies?: Record<string, string>;
    };
    return {
      key,
      name: id.slice(0, at),
      version: id.slice(at + 1),
      registry: String(t[1] ?? ""),
      optionalDependencies: Object.keys(meta.optionalDependencies ?? {}),
      integrity: typeof t[3] === "string" ? t[3] : null,
    };
  });
}

/** Caminho do pacote em node_modules, respeitando aninhamento (`pai/filho`). */
function installDir(pkg: LockPackage, byKey: Map<string, LockPackage>): string {
  if (pkg.key === pkg.name) return join("node_modules", pkg.name);
  const parentKey = pkg.key.slice(0, pkg.key.length - pkg.name.length - 1);
  const parent = byKey.get(parentKey);
  if (!parent)
    throw new SupplyChainError(`parent of ${pkg.key} not in lockfile`);
  return join(installDir(parent, byKey), "node_modules", pkg.name);
}

/** Normaliza os formatos de `license` de um package.json. */
export function licenseOf(pj: Record<string, unknown>): string | null {
  const one = (v: unknown): string | null => {
    if (typeof v === "string" && v.trim() !== "") return v.trim();
    if (typeof v === "object" && v !== null && "type" in v) {
      const t = (v as { type: unknown }).type;
      return typeof t === "string" && t !== "" ? t : null;
    }
    return null;
  };
  const direct = one(pj.license);
  if (direct) return direct;
  if (Array.isArray(pj.licenses)) {
    const all = pj.licenses.map(one).filter((s): s is string => s !== null);
    if (all.length > 0) return all.join(" OR ");
  }
  return null;
}

/**
 * Avalia uma expressão SPDX simples (OR, AND e parênteses) contra a lista aprovada.
 * `OR` basta uma alternativa aprovada; `AND` exige todas.
 */
export function isApproved(
  expr: string,
  allowed: ReadonlySet<string>,
): boolean {
  const tokens = expr
    .replace(/([()])/g, " $1 ")
    .split(/\s+/)
    .filter(Boolean);
  let i = 0;
  const parseOr = (): boolean => {
    let v = parseAnd();
    while (tokens[i] === "OR") {
      i += 1;
      const r = parseAnd();
      v = v || r;
    }
    return v;
  };
  const parseAnd = (): boolean => {
    let v = parseAtom();
    while (tokens[i] === "AND") {
      i += 1;
      const r = parseAtom();
      v = v && r;
    }
    return v;
  };
  const parseAtom = (): boolean => {
    const t = tokens[i];
    i += 1;
    if (t === "(") {
      const v = parseOr();
      i += 1; // ")"
      return v;
    }
    if (t === undefined) return false;
    // `X WITH exceção` não é aprovado: a exceção muda o que a licença permite
    if (tokens[i] === "WITH") {
      i += 2;
      return false;
    }
    return allowed.has(t.replace(/\+$/, "")) || allowed.has(t);
  };
  const result = parseOr();
  return result && i >= tokens.length;
}

function problemsFor(
  license: string | null,
  rulesLicense: string | null,
  policy: LicensePolicy,
  approvedComponentLicense = false,
): string[] {
  const allowed = new Set(policy.allowed);
  const problems: string[] = [];
  const check = (
    label: string,
    expr: string | null,
    componentApproved = false,
  ) => {
    if (expr === null) return;
    const tokens = expr.split(/[\s()]+/);
    for (const d of policy.denied) {
      if (tokens.includes(d.id))
        problems.push(`${label} ${d.id} denied: ${d.reason}`);
    }
    if (!componentApproved && !isApproved(expr, allowed))
      problems.push(`${label} "${expr}" not approved`);
  };
  if (license === null) problems.push("license not found");
  else check("license", license, approvedComponentLicense);
  check("rules license", rulesLicense);
  return [...new Set(problems)];
}

function purl(name: string, version: string): string {
  return `pkg:npm/${name.replace("@", "%40")}@${version}`;
}

function hexOfIntegrity(integrity: string | null) {
  const m = integrity?.match(/^sha512-(.+)$/);
  if (!m?.[1]) return undefined;
  return {
    alg: "SHA-512" as const,
    hex: Buffer.from(m[1], "base64").toString("hex"),
  };
}

export interface BuildOptions {
  root: string;
  lockText: string;
  thirdParty: ThirdPartyComponent[];
  policy: LicensePolicy;
}

/** Monta o inventário: dependências npm do lockfile mais os componentes de terceiros. */
export function buildInventory(opts: BuildOptions): InventoryRow[] {
  const pkgs = parseBunLock(opts.lockText);
  const byKey = new Map(pkgs.map((p) => [p.key, p]));
  const rows: InventoryRow[] = [];
  const licenseByName = new Map<string, string>();
  const missing: LockPackage[] = [];

  for (const p of pkgs) {
    const pj = join(opts.root, installDir(p, byKey), "package.json");
    if (!existsSync(pj)) {
      missing.push(p);
      continue;
    }
    const lic = licenseOf(JSON.parse(readFileSync(pj, "utf8")));
    if (lic) licenseByName.set(p.name, lic);
    rows.push(npmRow(p, lic, "package.json", opts.policy));
  }
  // Variante de plataforma que não foi instalada (ex.: binário de outro SO) herda a
  // licença do pacote que a declara como opcional.
  for (const p of missing) {
    const parent = pkgs.find((q) => q.optionalDependencies.includes(p.name));
    const lic = parent ? (licenseByName.get(parent.name) ?? null) : null;
    rows.push(
      npmRow(
        p,
        lic,
        parent ? `inherited from ${parent.name}` : "not installed",
        opts.policy,
      ),
    );
  }

  for (const c of opts.thirdParty) {
    const approvedComponentLicense = opts.policy.component_approvals?.some(
      (approval) =>
        approval.name === c.name &&
        approval.version === c.version &&
        approval.license === c.license,
    );
    const problems = problemsFor(
      c.license,
      c.rules_license,
      opts.policy,
      approvedComponentLicense,
    );
    if (!c.approved) problems.push("not approved");
    if (c.kind === "skill" && !/^[0-9a-f]{40}$/.test(c.commit ?? "")) {
      problems.push("third-party skill must be pinned by commit");
    }
    rows.push({
      component: c.name,
      version: c.version,
      kind: c.kind,
      license: c.license,
      rules_license: c.rules_license,
      origin: c.origin,
      approved: problems.length === 0,
      checked_at: c.checked_at,
      license_source: "third-party manifest",
      problems,
    });
  }
  return rows.sort(
    (a, b) =>
      a.component.localeCompare(b.component) ||
      a.version.localeCompare(b.version),
  );
}

function npmRow(
  p: LockPackage,
  lic: string | null,
  source: string,
  policy: LicensePolicy,
): InventoryRow {
  const problems = problemsFor(lic, null, policy);
  return {
    component: p.name,
    version: p.version,
    kind: "npm",
    license: lic ?? "NOASSERTION",
    rules_license: null,
    origin: p.registry === "" ? "https://registry.npmjs.org" : p.registry,
    approved: problems.length === 0,
    checked_at: null,
    license_source: source,
    integrity: hexOfIntegrity(p.integrity),
    purl: purl(p.name, p.version),
    problems,
  };
}

/** SBOM CycloneDX 1.5 com os mesmos componentes do inventário. */
export function toCycloneDx(
  rows: InventoryRow[],
  meta: { name: string; version: string; timestamp: string },
) {
  return {
    bomFormat: "CycloneDX",
    specVersion: "1.5",
    version: 1,
    metadata: {
      timestamp: meta.timestamp,
      component: {
        type: "application",
        name: meta.name,
        version: meta.version,
      },
    },
    components: rows.map((r) => ({
      type: r.kind === "npm" ? "library" : "application",
      name: r.component,
      version: r.version,
      ...(r.purl ? { purl: r.purl } : {}),
      licenses: [{ expression: r.license }],
      ...(r.integrity
        ? { hashes: [{ alg: r.integrity.alg, content: r.integrity.hex }] }
        : {}),
      externalReferences: [{ type: "distribution", url: r.origin }],
    })),
  };
}
