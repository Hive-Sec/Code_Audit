// KAN-75: recuperação de senha de um usuário local, fora da API.
// Uso: DATABASE_URL=postgres://... bun run admin:reset-password -- --user admin [--password-file CAMINHO]
// Sem --password-file, a senha vem da entrada padrão (sem eco se for terminal).
// A senha nunca é aceita como argumento: ficaria no histórico do shell e no `ps`.
import { readFileSync } from "node:fs";
import { resetPasswordFromCli } from "../src/app/auth/local-auth.service";
import { trimSecretFile } from "../src/app/auth/password";
import { TenantTx, createDb } from "../src/app/database/database";

const USAGE =
  "usage: bun run admin:reset-password -- --user NAME [--password-file PATH]";

function fail(message: string): never {
  console.error(message);
  process.exit(2);
}

function parseArgs(argv: string[]): { user: string; passwordFile?: string } {
  let user: string | undefined;
  let passwordFile: string | undefined;
  const args = argv[0] === "--" ? argv.slice(1) : argv;
  for (let i = 0; i < args.length; i++) {
    const arg = args[i] as string;
    if (arg === "--password" || arg.startsWith("--password=")) {
      fail(
        "refusing --password: pass the password on stdin or with --password-file",
      );
    }
    if (arg === "--user") user = args[++i];
    else if (arg === "--password-file") passwordFile = args[++i];
    else fail(USAGE);
  }
  if (!user) fail(USAGE);
  return { user, passwordFile };
}

/** Lê uma linha do terminal sem eco (modo raw). */
function readHidden(prompt: string): Promise<string> {
  return new Promise((resolve, reject) => {
    const stdin = process.stdin;
    process.stderr.write(prompt);
    stdin.setRawMode(true);
    stdin.resume();
    stdin.setEncoding("utf8");
    let value = "";
    const done = (err?: Error) => {
      stdin.setRawMode(false);
      stdin.pause();
      stdin.removeListener("data", onData);
      process.stderr.write("\n");
      if (err) reject(err);
      else resolve(value);
    };
    const onData = (chunk: string) => {
      for (const ch of chunk) {
        if (ch === "\r" || ch === "\n" || ch === "\u0004") return done();
        if (ch === "\u0003") return done(new Error("aborted"));
        if (ch === "\u007f" || ch === "\b") value = value.slice(0, -1);
        else value += ch;
      }
    };
    stdin.on("data", onData);
  });
}

async function readPassword(passwordFile?: string): Promise<string> {
  if (passwordFile) return trimSecretFile(readFileSync(passwordFile, "utf8"));
  if (process.stdin.isTTY) {
    const first = await readHidden("New password: ");
    const again = await readHidden("Repeat password: ");
    if (first !== again) fail("passwords do not match");
    return first;
  }
  return trimSecretFile(await Bun.stdin.text());
}

const url = process.env.DATABASE_URL;
if (!url) fail("DATABASE_URL is required");
const { user, passwordFile } = parseArgs(process.argv.slice(2));
const password = await readPassword(passwordFile);
if (password.length === 0) fail("empty password");

const db = createDb(url);
try {
  await resetPasswordFromCli(db, new TenantTx(db), user, password);
  console.log(`password reset for ${user}; it must be changed at next login`);
} catch (e) {
  // As mensagens de resetPasswordFromCli são fixas e não contêm a senha.
  console.error(`reset failed: ${(e as Error).message}`);
  process.exitCode = 1;
} finally {
  await db.destroy();
}
