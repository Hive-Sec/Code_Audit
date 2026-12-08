import { afterAll, beforeAll, describe, expect, spyOn, test } from "bun:test";
import {
  existsSync,
  lstatSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  realpathSync,
  statSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { NestExpressApplication } from "@nestjs/platform-express";
import { LocalAuthService } from "../../src/app/auth/local-auth.service";
import { createApp } from "../../src/app/bootstrap";
import { loadConfig } from "../../src/app/config/config";
import {
  ProjectError,
  type ProjectSummary,
  listProjects,
  resolveProject,
  snapshotProject,
} from "../../src/app/projects/projects";
import { FAKE_EVIDENCE_MASTER_KEY } from "../helpers/fake-secrets";

// KAN-111: projetos locais vindos de diretório montado.

const SHA_MAIN = "a".repeat(40);
const SHA_DETACHED = "b".repeat(40);
const SHA_PACKED = "c".repeat(40);

const tmp = (prefix: string) => mkdtempSync(join(tmpdir(), prefix));

/** Monta um diretório base com projetos variados, sem executar `git`. */
function makeBase() {
  const root = tmp("hive-projects-");
  const base = join(root, "projects");
  const outside = join(root, "outside");
  mkdirSync(base);
  mkdirSync(outside);
  writeFileSync(join(outside, "secret.txt"), "outside data");

  // Repositório com HEAD simbólico e ref solta.
  const app = join(base, "app");
  mkdirSync(join(app, ".git", "refs", "heads"), { recursive: true });
  writeFileSync(join(app, ".git", "HEAD"), "ref: refs/heads/main\n");
  writeFileSync(join(app, ".git", "refs", "heads", "main"), `${SHA_MAIN}\n`);
  mkdirSync(join(app, "src"));
  writeFileSync(join(app, "src", "index.ts"), "export const x = 1;\n");
  writeFileSync(join(app, "README.md"), "hello");

  // HEAD destacado.
  const detached = join(base, "detached");
  mkdirSync(join(detached, ".git"), { recursive: true });
  writeFileSync(join(detached, ".git", "HEAD"), `${SHA_DETACHED}\n`);

  // Ref só em packed-refs.
  const packed = join(base, "packed");
  mkdirSync(join(packed, ".git"), { recursive: true });
  writeFileSync(join(packed, ".git", "HEAD"), "ref: refs/heads/dev\n");
  writeFileSync(
    join(packed, ".git", "packed-refs"),
    `# pack-refs with: peeled\n${SHA_PACKED} refs/heads/dev\n`,
  );

  // HEAD apontando (via ref) para fora do repositório: não pode ser lido.
  const escapeRef = join(base, "escape-ref");
  mkdirSync(join(escapeRef, ".git", "refs", "heads"), { recursive: true });
  writeFileSync(join(escapeRef, ".git", "HEAD"), "ref: refs/heads/main\n");
  writeFileSync(join(outside, "ref"), `${SHA_MAIN}\n`);
  symlinkSync(
    join(outside, "ref"),
    join(escapeRef, ".git", "refs", "heads", "main"),
  );

  // Sem git.
  mkdirSync(join(base, "plain"));
  writeFileSync(join(base, "plain", "a.txt"), "12345");

  // Ignorados na listagem: oculto, arquivo solto e link simbólico.
  mkdirSync(join(base, ".hidden"));
  writeFileSync(join(base, "loose-file"), "x");
  symlinkSync(outside, join(base, "evil"));

  return { root, base, outside };
}

describe("listProjects (KAN-111)", () => {
  const { base, root } = makeBase();

  test("lists direct subdirectories, skipping hidden entries, files and links", async () => {
    const projects = await listProjects(base);
    expect(projects.map((p) => p.name)).toEqual([
      "app",
      "detached",
      "escape-ref",
      "packed",
      "plain",
    ]);
  });

  test("detects git repositories and reads HEAD without running git", async () => {
    const byName = new Map((await listProjects(base)).map((p) => [p.name, p]));
    expect(byName.get("app")).toMatchObject({
      isGitRepo: true,
      head: SHA_MAIN,
    });
    expect(byName.get("detached")?.head).toBe(SHA_DETACHED);
    expect(byName.get("packed")?.head).toBe(SHA_PACKED);
    expect(byName.get("escape-ref")).toMatchObject({
      isGitRepo: true,
      head: null,
    });
    expect(byName.get("plain")).toMatchObject({ isGitRepo: false, head: null });
  });

  test("reports an approximate size that excludes .git", async () => {
    const byName = new Map((await listProjects(base)).map((p) => [p.name, p]));
    expect(byName.get("plain")?.sizeBytes).toBe(5);
    expect(byName.get("app")?.sizeBytes).toBe(
      "export const x = 1;\n".length + "hello".length,
    );
  });

  test("a missing base directory is a typed error", async () => {
    await expect(listProjects(join(root, "nope"))).rejects.toMatchObject({
      code: "projects_dir_missing",
    });
  });
});

describe("resolveProject (KAN-111)", () => {
  const { base, root } = makeBase();

  const codeOf = async (p: Promise<unknown>) => {
    try {
      await p;
    } catch (e) {
      expect(e).toBeInstanceOf(ProjectError);
      return (e as ProjectError).code;
    }
    return "ok";
  };

  test("resolves a valid project to its real path", async () => {
    expect(await resolveProject(base, "app")).toBe(
      join(realpathSync(base), "app"),
    );
  });

  test("refuses '.', '..', separators and names outside the allowed set", async () => {
    for (const name of [
      ".",
      "..",
      "../outside",
      "a/b",
      "",
      "x".repeat(101),
      "a b",
      "ção",
    ]) {
      expect(await codeOf(resolveProject(base, name))).toBe(
        "invalid_project_name",
      );
    }
  });

  test("refuses a symbolic link that points outside the base", async () => {
    expect(await codeOf(resolveProject(base, "evil"))).toBe(
      "project_outside_base",
    );
  });

  test("missing projects and plain files are not found", async () => {
    expect(await codeOf(resolveProject(base, "ghost"))).toBe(
      "project_not_found",
    );
    expect(await codeOf(resolveProject(base, "loose-file"))).toBe(
      "project_not_found",
    );
    expect(await codeOf(resolveProject(join(root, "nope"), "app"))).toBe(
      "projects_dir_missing",
    );
  });
});

/** Fotografia (caminho → conteúdo/tipo) para provar que a origem não mudou. */
function fingerprint(dir: string): string[] {
  const out: string[] = [];
  const walk = (rel: string) => {
    for (const name of readdirSync(join(dir, rel)).sort()) {
      const path = join(dir, rel, name);
      const st = lstatSync(path);
      if (st.isDirectory()) {
        out.push(`d ${join(rel, name)} ${st.mtimeMs}`);
        walk(join(rel, name));
      } else if (st.isSymbolicLink()) {
        out.push(`l ${join(rel, name)}`);
      } else {
        out.push(`f ${join(rel, name)} ${readFileSync(path, "utf8")}`);
      }
    }
  };
  walk("");
  return out;
}

describe("snapshotProject (KAN-111)", () => {
  const { base, root, outside } = makeBase();
  const app = join(base, "app");
  symlinkSync(join(outside, "secret.txt"), join(app, "link-out.txt"));
  symlinkSync(outside, join(app, "src", "dir-out"));
  symlinkSync("README.md", join(app, "link-in.md"));
  mkdirSync(join(app, "vendor", "sub", ".git"), { recursive: true });
  writeFileSync(join(app, "vendor", "sub", ".git", "config"), "[core]");
  writeFileSync(join(app, "vendor", "sub", "lib.js"), "module.exports = 1;");

  test("copies regular files, skips links and .git, and leaves the source untouched", async () => {
    const before = fingerprint(app);
    const job = join(root, "job-1");
    const result = await snapshotProject(base, "app", job);

    expect(result.skippedSymlinks).toBe(3);
    expect(result.files).toBe(3);
    expect(readFileSync(join(job, "README.md"), "utf8")).toBe("hello");
    expect(readFileSync(join(job, "vendor", "sub", "lib.js"), "utf8")).toBe(
      "module.exports = 1;",
    );
    expect(existsSync(join(job, ".git"))).toBe(false);
    expect(existsSync(join(job, "vendor", "sub", ".git"))).toBe(false);
    expect(existsSync(join(job, "link-out.txt"))).toBe(false);
    expect(existsSync(join(job, "link-in.md"))).toBe(false);
    expect(existsSync(join(job, "src", "dir-out"))).toBe(false);
    // Nada executável no snapshot.
    expect(statSync(join(job, "README.md")).mode & 0o111).toBe(0);
    expect(fingerprint(app)).toEqual(before);
  });

  test("fails closed above the size limit and removes the partial copy", async () => {
    const job = join(root, "job-size");
    const err = await snapshotProject(base, "app", job, {
      maxBytes: 10,
      maxFiles: 1_000,
    }).catch((e) => e);
    expect(err).toBeInstanceOf(ProjectError);
    expect(err.code).toBe("snapshot_limit_exceeded");
    expect(readdirSync(job)).toEqual([]);
  });

  test("fails closed above the file-count limit", async () => {
    const job = join(root, "job-count");
    const err = await snapshotProject(base, "app", job, {
      maxBytes: 1_000_000,
      maxFiles: 2,
    }).catch((e) => e);
    expect(err.code).toBe("snapshot_limit_exceeded");
    expect(readdirSync(job)).toEqual([]);
  });

  test("refuses a destination inside the mounted directory or not empty", async () => {
    const inside = await snapshotProject(
      base,
      "plain",
      join(base, "plain", "out"),
    ).catch((e) => e);
    expect(inside.code).toBe("snapshot_destination_invalid");
    expect(existsSync(join(base, "plain", "out"))).toBe(false);

    const busy = join(root, "job-busy");
    mkdirSync(busy);
    writeFileSync(join(busy, "keep"), "x");
    const notEmpty = await snapshotProject(base, "plain", busy).catch((e) => e);
    expect(notEmpty.code).toBe("snapshot_destination_invalid");
    expect(readFileSync(join(busy, "keep"), "utf8")).toBe("x");
  });

  test("refuses a project that escapes the base through a link", async () => {
    const err = await snapshotProject(
      base,
      "evil",
      join(root, "job-evil"),
    ).catch((e) => e);
    expect(err.code).toBe("project_outside_base");
  });
});

describe("GET /api/v1/projects (KAN-111)", () => {
  const { base, root } = makeBase();
  let app: NestExpressApplication;
  let url: string;
  let missingApp: NestExpressApplication;
  let missingUrl: string;

  const start = async (projectsDir: string) => {
    // Banco inexistente: a sessão é simulada abaixo, nada aqui toca o Postgres.
    const a = await createApp(
      loadConfig({
        DATABASE_URL: "postgres://u:p@127.0.0.1:1/x",
        EVIDENCE_MASTER_KEY: FAKE_EVIDENCE_MASTER_KEY,
        HIVE_PROJECTS_DIR: projectsDir,
      }),
    );
    spyOn(a.get(LocalAuthService), "authenticate").mockImplementation(
      async (token: string) =>
        token === "valid-session"
          ? {
              id: "11111111-1111-1111-1111-111111111111",
              username: "admin",
              role: "admin",
              mustChangePassword: false,
            }
          : null,
    );
    await a.listen(0, "127.0.0.1");
    return { a, u: (await a.getUrl()).replace("[::1]", "127.0.0.1") };
  };

  beforeAll(async () => {
    ({ a: app, u: url } = await start(base));
    ({ a: missingApp, u: missingUrl } = await start(join(root, "nope")));
  });
  afterAll(async () => {
    await app?.close();
    await missingApp?.close();
  });

  const get = (baseUrl: string, cookie?: string) =>
    fetch(`${baseUrl}/api/v1/projects`, {
      headers: cookie ? { cookie } : {},
    });

  test("requires a session", async () => {
    const none = await get(url);
    expect(none.status).toBe(401);
    expect(await none.json()).toEqual({
      error: { code: "unauthenticated", message: "authentication required" },
    });
    expect((await get(url, "hive_session=forged")).status).toBe(401);
  });

  test("returns the project list", async () => {
    const r = await get(url, "hive_session=valid-session");
    expect(r.status).toBe(200);
    expect(r.headers.get("cache-control")).toBe("no-store");
    const body = (await r.json()) as {
      projects: ProjectSummary[];
      warning?: string;
    };
    expect(body.warning).toBeUndefined();
    expect(body.projects.map((p) => p.name)).toEqual([
      "app",
      "detached",
      "escape-ref",
      "packed",
      "plain",
    ]);
    expect(body.projects[0]).toEqual({
      name: "app",
      sizeBytes: "export const x = 1;\n".length + "hello".length,
      isGitRepo: true,
      head: SHA_MAIN,
    });
  });

  test("a missing projects directory is an empty list with a warning", async () => {
    const r = await get(missingUrl, "hive_session=valid-session");
    expect(r.status).toBe(200);
    expect(await r.json()).toEqual({
      projects: [],
      warning: "projects_dir_missing",
    });
  });
});
