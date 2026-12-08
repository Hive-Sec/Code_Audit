import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  FetchError,
  type FetchRuntime,
  discardFetch,
  fetchCommit,
  gitHardening,
  parseRepoUrl,
} from "../../src/runner/fetch";
import { FAKE_GH_APP_TOKEN } from "../helpers/fake-secrets";

const GIT = Bun.which("git");
const hasGit = GIT !== null;
const TOKEN = FAKE_GH_APP_TOKEN;

let base: string;
let origin: string;
let work: string;
let sha: string;

const git = (args: string[], cwd: string, env: Record<string, string> = {}) => {
  const p = Bun.spawnSync([GIT as string, ...args], {
    cwd,
    env: { ...process.env, ...env } as Record<string, string>,
    stdout: "pipe",
    stderr: "pipe",
  });
  if (p.exitCode !== 0) {
    throw new Error(`git ${args.join(" ")}: ${p.stderr.toString()}`);
  }
  return p.stdout.toString();
};

const systemEnv = () => {
  const env: Record<string, string> = {};
  for (const key of [
    "PATH",
    "SystemRoot",
    "SYSTEMROOT",
    "TEMP",
    "TMP",
    "TMPDIR",
  ]) {
    const v = process.env[key];
    if (v !== undefined) env[key] = v;
  }
  return env;
};

const rt = (over: Partial<FetchRuntime> = {}): FetchRuntime => ({
  gitBin: GIT as string,
  workDir: work,
  systemEnv: systemEnv(),
  timeoutMs: 60_000,
  ...over,
});

/** Tudo que ficou no diretório do job, inclusive o .git. */
const everyFile = (dir: string): string[] => {
  const out: string[] = [];
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const p = join(dir, entry.name);
    if (entry.isDirectory()) out.push(...everyFile(p));
    else out.push(p);
  }
  return out;
};

beforeEach(() => {
  if (!hasGit) return;
  base = mkdtempSync(join(tmpdir(), "hive-fetch-"));
  origin = join(base, "origin");
  work = join(base, "work");
  mkdirSync(origin);
  mkdirSync(work);

  git(["init", "--quiet", "-b", "main"], origin);
  git(["config", "user.email", "t@example.test"], origin);
  git(["config", "user.name", "t"], origin);
  // O teste busca um sha que não é a ponta de um ref, como o job faz.
  git(["config", "uploadpack.allowAnySHA1InWant", "true"], origin);
  writeFileSync(join(origin, "app.py"), "print('oi')\n");
  git(["add", "."], origin);
  git(["commit", "--quiet", "-m", "primeiro"], origin);
  sha = git(["rev-parse", "HEAD"], origin).trim();
});

afterEach(() => {
  if (base) rmSync(base, { recursive: true, force: true });
});

describe.skipIf(!hasGit)("FETCH (RF-SCN-01, RNF-03)", () => {
  test("entrega a árvore no commit pedido", async () => {
    const res = await fetchCommit(
      { repoUrl: origin, commitSha: sha, allowLocalPath: true },
      rt(),
    );
    expect(res.tree).toBe(join(res.root, "tree"));
    expect(readFileSync(join(res.tree, "app.py"), "utf8")).toBe(
      "print('oi')\n",
    );
    discardFetch(res);
    expect(existsSync(res.root)).toBe(false);
  });

  test("é raso: um único commit, sem histórico", async () => {
    writeFileSync(join(origin, "segundo.py"), "x\n");
    git(["add", "."], origin);
    git(["commit", "--quiet", "-m", "segundo"], origin);
    const head = git(["rev-parse", "HEAD"], origin).trim();

    const res = await fetchCommit(
      { repoUrl: origin, commitSha: head, allowLocalPath: true },
      rt(),
    );
    // Um commit só: nem o pai do alvo veio junto.
    const count = git(["rev-list", "--count", "HEAD"], res.tree).trim();
    expect(count).toBe("1");
    const parents = git(
      ["rev-list", "--parents", "-1", "HEAD"],
      res.tree,
    ).trim();
    expect(parents.split(" ")).toHaveLength(1);
    discardFetch(res);
  });

  test("não busca submódulo nem materializa LFS", async () => {
    const sub = join(base, "suborigin");
    mkdirSync(sub);
    git(["init", "--quiet", "-b", "main"], sub);
    git(["config", "user.email", "t@example.test"], sub);
    git(["config", "user.name", "t"], sub);
    writeFileSync(join(sub, "sub.txt"), "sub\n");
    git(["add", "."], sub);
    git(["commit", "--quiet", "-m", "sub"], sub);

    git(
      [
        "-c",
        "protocol.file.allow=always",
        "submodule",
        "add",
        "--quiet",
        sub,
        "vendor/sub",
      ],
      origin,
    );
    writeFileSync(
      join(origin, "big.bin"),
      "version https://git-lfs.github.com/spec/v1\noid sha256:0f1e2d\nsize 1024\n",
    );
    writeFileSync(
      join(origin, ".gitattributes"),
      "*.bin filter=lfs diff=lfs merge=lfs -text\n",
    );
    git(["add", "."], origin);
    git(["commit", "--quiet", "-m", "submodulo e lfs"], origin);
    const head = git(["rev-parse", "HEAD"], origin).trim();

    const res = await fetchCommit(
      { repoUrl: origin, commitSha: head, allowLocalPath: true },
      rt(),
    );
    // .gitmodules veio (é conteúdo do cliente), o conteúdo do submódulo não.
    expect(existsSync(join(res.tree, ".gitmodules"))).toBe(true);
    expect(existsSync(join(res.tree, "vendor/sub/sub.txt"))).toBe(false);
    // Ponteiro do LFS continua ponteiro: nada foi baixado nem convertido.
    expect(readFileSync(join(res.tree, "big.bin"), "utf8")).toStartWith(
      "version https://git-lfs.github.com/spec",
    );
    discardFetch(res);
  });

  test("nenhum hook do cliente ou do host roda", async () => {
    // Hook no host (config global) e hook no repositório de origem: nenhum dos
    // dois pode executar, e o canário prova que não executaram.
    const canary = join(base, "canary");
    const hostHooks = join(base, "hosthooks");
    mkdirSync(hostHooks);
    writeFileSync(
      join(hostHooks, "post-checkout"),
      `#!/bin/sh\ntouch "${canary.replace(/\\/g, "/")}"\n`,
      { mode: 0o755 },
    );
    git(["config", "--global", "core.hooksPath", hostHooks], base);
    writeFileSync(
      join(origin, ".git/hooks/post-checkout"),
      "#!/bin/sh\nexit 1\n",
      {
        mode: 0o755,
      },
    );

    const res = await fetchCommit(
      { repoUrl: origin, commitSha: sha, allowLocalPath: true },
      rt({ systemEnv: { ...systemEnv(), HOME: base, USERPROFILE: base } }),
    );
    expect(existsSync(canary)).toBe(false);
    expect(readFileSync(join(res.tree, "app.py"), "utf8")).toContain("oi");
    discardFetch(res);
  });

  test("recusa commit e origem inválidos antes de tocar em disco", async () => {
    const bad = [
      [
        "sha curto",
        { repoUrl: origin, commitSha: "abc123", allowLocalPath: true },
      ],
      [
        "sha com caminho",
        {
          repoUrl: origin,
          commitSha: "../../etc/passwd",
          allowLocalPath: true,
        },
      ],
      [
        "sha com opção",
        {
          repoUrl: origin,
          commitSha: "--upload-pack=id",
          allowLocalPath: true,
        },
      ],
    ] as const;
    for (const [nome, req] of bad) {
      const err = await fetchCommit(req, rt()).then(
        () => null,
        (e) => e,
      );
      expect(err, nome).toBeInstanceOf(FetchError);
      expect((err as FetchError).code, nome).toBe("fetch_invalid_commit");
    }
    expect(readdirSync(work)).toHaveLength(0);
  });

  test("URL de origem fora da política é recusada", () => {
    const cases: Array<[string, string]> = [
      ["http://github.com/a/b.git", "fetch_invalid_source"],
      ["https://gitlab.com/a/b.git", "fetch_forbidden_host"],
      ["https://github.com.evil.test/a/b.git", "fetch_forbidden_host"],
      ["https://user:tok@github.com/a/b.git", "fetch_invalid_source"],
      ["https://github.com:8443/a/b.git", "fetch_invalid_source"],
      ["https://github.com/a/b.git?x=1", "fetch_invalid_source"],
      ["https://github.com/a", "fetch_invalid_source"],
      ["file:///etc", "fetch_invalid_source"],
      ["ext::sh -c id", "fetch_invalid_source"],
    ];
    for (const [url, code] of cases) {
      let err: unknown = null;
      try {
        parseRepoUrl(url);
      } catch (e) {
        err = e;
      }
      expect(err, url).toBeInstanceOf(FetchError);
      expect((err as FetchError).code, url).toBe(code);
    }
    expect(parseRepoUrl("https://github.com/Hive-Sec/Code_Audit")).toBe(
      "https://github.com/Hive-Sec/Code_Audit.git",
    );
    expect(parseRepoUrl("https://github.com/Hive-Sec/Code_Audit.git/")).toBe(
      "https://github.com/Hive-Sec/Code_Audit.git",
    );
  });

  test("sem token não segue; token não aparece em argv nem no disco", async () => {
    const err = await fetchCommit(
      { repoUrl: "https://github.com/Hive-Sec/Code_Audit.git", commitSha: sha },
      rt(),
    ).then(
      () => null,
      (e) => e,
    );
    expect((err as FetchError).code).toBe("fetch_no_token");

    const res = await fetchCommit(
      {
        repoUrl: origin,
        commitSha: sha,
        readToken: TOKEN,
        allowLocalPath: true,
      },
      rt(),
    );
    // O comando é fixo: nada do cliente entra em argv.
    const argv = gitHardening(join(res.root, "hooks"), true).join(" ");
    expect(argv).not.toContain(TOKEN);

    // E o token só existe no diretório descartável, fora da árvore.
    const inTree = everyFile(res.tree).filter(
      (f) =>
        statSync(f).size < 1_000_000 && readFileSync(f, "utf8").includes(TOKEN),
    );
    expect(inTree).toEqual([]);
    discardFetch(res);
    expect(existsSync(res.root)).toBe(false);
  });

  test("falha e limpa o diretório quando o commit não existe na origem", async () => {
    const missing = "0".repeat(40);
    const err = await fetchCommit(
      { repoUrl: origin, commitSha: missing, allowLocalPath: true },
      rt(),
    ).then(
      () => null,
      (e) => e,
    );
    expect(err).toBeInstanceOf(FetchError);
    expect((err as FetchError).code).toBe("fetch_failed");
    expect(readdirSync(work)).toHaveLength(0);
  });

  test("respeita o tempo limite do estágio", async () => {
    const err = await fetchCommit(
      { repoUrl: origin, commitSha: sha, allowLocalPath: true },
      rt({ timeoutMs: 1 }),
    ).then(
      () => null,
      (e) => e,
    );
    expect((err as FetchError).code).toBe("fetch_timeout");
    expect(readdirSync(work)).toHaveLength(0);
  });
});
