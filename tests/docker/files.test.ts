// KAN-113: conferência estática dos arquivos de implantação (sem Docker).
import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";

const ROOT = join(import.meta.dir, "..", "..");
const read = (name: string) => readFileSync(join(ROOT, name), "utf8");

const dockerfile = read("Dockerfile");
const compose = read("compose.yaml");
const envExample = read(".env.example");
const entrypoint = read("docker/entrypoint.sh");

/** Linhas sem comentários, para que um comentário não satisfaça a checagem. */
const code = (text: string) =>
  text
    .split("\n")
    .filter((l) => !l.trim().startsWith("#"))
    .join("\n");

/** Bloco de um serviço do compose (do nome até o próximo serviço/seção). */
function service(name: string): string {
  const lines = compose.split("\n");
  const start = lines.indexOf(`  ${name}:`);
  if (start < 0) throw new Error(`service ${name} not found`);
  const end = lines.findIndex(
    (l, i) => i > start && /^( {2}|)[A-Za-z][\w-]*:/.test(l),
  );
  return code(lines.slice(start, end < 0 ? undefined : end).join("\n"));
}

describe("Dockerfile", () => {
  test("pins the official sha256 of every scanner download", () => {
    for (const [file, sha] of [
      [
        "gitleaks_8.30.1_linux_x64.tar.gz",
        "551f6fc83ea457d62a0d98237cbad105af8d557003051f41f3e7ca7b3f2470eb",
      ],
      [
        "trivy_0.72.0_Linux-64bit.tar.gz",
        "bbb64b9695866ce4a7a8f5c9592002c5961cab378577fa3f8a040df362b9b2ea",
      ],
      [
        "osv-scanner_linux_amd64",
        "160c6253e2922e9e0a6a9771c5c4c40a4b3c6090b34a3cdd5e80c96cc2e4218b",
      ],
    ]) {
      expect(dockerfile).toContain(`echo "${sha}  ${file}" | sha256sum -c -`);
    }
    expect(dockerfile).toContain("--only-binary=:all: semgrep==1.183.0");
    expect(code(dockerfile)).not.toMatch(/curl[^\n]*\|\s*(ba)?sh\b/);
  });

  test("runs as the unprivileged hive user (uid 10001)", () => {
    const users = [...code(dockerfile).matchAll(/^USER\s+(\S+)/gm)].map(
      (m) => m[1],
    );
    expect(users.length).toBeGreaterThan(0);
    expect(users.at(-1)).toBe("hive");
    expect(dockerfile).toContain("--uid 10001");
    expect(dockerfile).toContain("--gid 10001");
  });

  test("uses the entrypoint script and the bun health check", () => {
    expect(dockerfile).toContain('ENTRYPOINT ["/app/docker/entrypoint.sh"]');
    expect(dockerfile).toMatch(/HEALTHCHECK[\s\S]*"bun"[\s\S]*\/health/);
    expect(dockerfile).toContain("EXPOSE 3000");
  });
});

describe("entrypoint", () => {
  test("applies migrations unless skipped, then execs the server", () => {
    expect(entrypoint).toContain("set -eu");
    expect(entrypoint).toContain("bun run migrate up");
    expect(entrypoint).toContain("HIVE_SKIP_MIGRATIONS");
    expect(entrypoint).toContain("exec bun src/main.ts");
  });

  test("has the update-db and admin-reset-password subcommands", () => {
    expect(entrypoint).toContain("--download-db-only");
    expect(entrypoint).toContain("--download-offline-databases");
    expect(entrypoint).toContain("bun run admin:reset-password");
  });
});

describe("compose.yaml", () => {
  const hive = service("hive");
  const postgres = service("postgres");

  test("hardens the hive service", () => {
    expect(hive).toMatch(/^\s+read_only: true$/m);
    expect(hive).toMatch(/cap_drop:\s*\n\s+- ALL/);
    expect(hive).toContain("no-new-privileges:true");
    expect(hive).toMatch(/pids_limit: \d+/);
    expect(hive).toMatch(/mem_limit: /);
  });

  test("mounts projects read-only and never the docker socket", () => {
    expect(hive).toContain(
      "${HIVE_PROJECTS_HOST_DIR:-./projects}:/projects:ro",
    );
    expect(code(compose)).not.toContain("docker.sock");
    expect(code(compose)).not.toContain("privileged");
  });

  test("publishes the app on 127.0.0.1 only and postgres not at all", () => {
    const ports = [...hive.matchAll(/^\s+- "([^"]+)"$/gm)]
      .map((m) => m[1] as string)
      .filter((p) => /:\d+$/.test(p));
    expect(ports).toEqual(["127.0.0.1:3000:3000"]);
    expect(postgres).not.toContain("ports:");
  });

  test("waits for a healthy database", () => {
    expect(hive).toMatch(/condition: service_healthy/);
    expect(postgres).toContain("pg_isready");
  });
});

describe(".env.example", () => {
  const values = new Map(
    envExample
      .split("\n")
      .filter((l) => /^[A-Z_][A-Z0-9_]*=/.test(l))
      .map((l) => [l.slice(0, l.indexOf("=")), l.slice(l.indexOf("=") + 1)]),
  );

  test("ships no secret values", () => {
    for (const name of [
      "EVIDENCE_MASTER_KEY",
      "POSTGRES_PASSWORD",
      "HIVE_AI_API_KEY",
    ]) {
      expect(values.has(name)).toBe(true);
      expect(values.get(name)).toBe("");
    }
  });

  test("builds DATABASE_URL from POSTGRES_PASSWORD", () => {
    expect(values.get("DATABASE_URL")).toBe(
      "postgres://hive:${POSTGRES_PASSWORD}@postgres:5432/hive",
    );
  });
});

describe(".gitignore", () => {
  test("ignores the local .env and the projects directory", () => {
    const lines = read(".gitignore").split("\n");
    expect(lines).toContain(".env");
    expect(lines).toContain("projects/");
  });
});
