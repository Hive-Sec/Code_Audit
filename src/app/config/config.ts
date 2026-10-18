// Configuração validada na subida: um valor ausente derruba o processo antes de
// aceitar tráfego, em vez de falhar na primeira requisição.
export const CONFIG = Symbol("CONFIG");

export interface AppConfig {
  port: number;
  databaseUrl: string;
  githubWebhookSecret: string;
}

export function loadConfig(
  env: Record<string, string | undefined> = process.env,
): AppConfig {
  const problems: string[] = [];

  const databaseUrl = env.DATABASE_URL ?? "";
  if (!/^postgres(ql)?:\/\//.test(databaseUrl)) {
    problems.push("DATABASE_URL must be a postgres:// URL");
  }

  const githubWebhookSecret = env.GITHUB_WEBHOOK_SECRET ?? "";
  if (githubWebhookSecret.length < 16) {
    problems.push("GITHUB_WEBHOOK_SECRET must have at least 16 characters");
  }

  const port = Number(env.PORT ?? 3000);
  if (!Number.isInteger(port) || port < 0 || port > 65535) {
    problems.push("PORT must be an integer between 0 and 65535");
  }

  // Lista todos os problemas de uma vez, sem ecoar os valores (podem ser segredos).
  if (problems.length > 0) {
    throw new Error(`invalid configuration: ${problems.join("; ")}`);
  }
  return { port, databaseUrl, githubWebhookSecret };
}
