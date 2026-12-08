// Configuração validada na subida: um valor ausente derruba o processo antes de
// aceitar tráfego, em vez de falhar na primeira requisição.
export const CONFIG = Symbol("CONFIG");

export interface AppConfig {
  port: number;
  databaseUrl: string;
  githubWebhookSecret: string;
  /** Id numérico da GitHub App (RF-REP-01, KAN-43). */
  githubAppId: string;
  /** Chave privada RSA da App, PEM completo (com as quebras de linha). */
  githubAppPrivateKey: string;
  /** Chave mestra da evidência curta (RN-32), 64 caracteres hex. */
  evidenceMasterKey: string;
  /** API do runtime (seção 8.3): gRPC sobre HTTP/2, só com certificado de cliente. */
  runtimePort: number;
  runtimeTlsCert: string;
  runtimeTlsKey: string;
  runtimeTlsCa: string;
  /** Autenticação local (KAN-75): aplicadas só na primeira inicialização. */
  adminUser: string;
  adminPassword: string;
  /** Arquivo com a senha do admin inicial; tem precedência sobre adminPassword. */
  adminPasswordFile: string | null;
  /** Nome do tenant da instância (provisório até o KAN-103). */
  instanceName: string;
  /** `Secure` nos cookies de sessão/CSRF; ligar sempre que houver TLS. */
  cookieSecure: boolean;
}

function required(
  value: string | undefined,
  name: string,
  problems: string[],
): string {
  if (!value || value.length === 0) {
    problems.push(`${name} is required`);
    return "";
  }
  return value;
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

  // RN-32: sem chave mestra a evidência não teria como ser cifrada, então a
  // subida falha em vez de gravar em claro.
  const evidenceMasterKey = env.EVIDENCE_MASTER_KEY ?? "";
  if (!/^[0-9a-f]{64}$/i.test(evidenceMasterKey)) {
    problems.push("EVIDENCE_MASTER_KEY must be 64 hex characters");
  }

  const githubAppId = env.GITHUB_APP_ID ?? "";
  if (!/^\d+$/.test(githubAppId)) {
    problems.push("GITHUB_APP_ID must be numeric");
  }

  const githubAppPrivateKey = env.GITHUB_APP_PRIVATE_KEY ?? "";
  if (
    !githubAppPrivateKey.includes("BEGIN") ||
    !githubAppPrivateKey.includes("PRIVATE KEY")
  ) {
    problems.push("GITHUB_APP_PRIVATE_KEY must be a PEM private key");
  }

  // mTLS obrigatório: sem certificado de cliente a rota do runtime não sobe.
  const runtimePort = Number(env.RUNTIME_PORT ?? 50051);
  if (
    !Number.isInteger(runtimePort) ||
    runtimePort < 1 ||
    runtimePort > 65535
  ) {
    problems.push("RUNTIME_PORT must be an integer between 1 and 65535");
  }
  const runtimeTlsCert = required(
    env.RUNTIME_TLS_CERT,
    "RUNTIME_TLS_CERT",
    problems,
  );
  const runtimeTlsKey = required(
    env.RUNTIME_TLS_KEY,
    "RUNTIME_TLS_KEY",
    problems,
  );
  const runtimeTlsCa = required(env.RUNTIME_TLS_CA, "RUNTIME_TLS_CA", problems);

  // KAN-75: nada aqui é obrigatório; os padrões seguem o Grafana (admin/admin).
  const adminUser = env.HIVE_ADMIN_USER || "admin";
  const adminPassword = env.HIVE_ADMIN_PASSWORD || "admin";
  const adminPasswordFile = env.HIVE_ADMIN_PASSWORD__FILE || null;
  const instanceName = env.HIVE_INSTANCE_NAME || "default";
  const cookieSecure = env.HIVE_COOKIE_SECURE === "true";

  // Lista todos os problemas de uma vez, sem ecoar os valores (podem ser segredos).
  if (problems.length > 0) {
    throw new Error(`invalid configuration: ${problems.join("; ")}`);
  }
  return {
    port,
    databaseUrl,
    githubWebhookSecret,
    githubAppId,
    githubAppPrivateKey,
    evidenceMasterKey,
    runtimePort,
    runtimeTlsCert,
    runtimeTlsKey,
    runtimeTlsCa,
    adminUser,
    adminPassword,
    adminPasswordFile,
    instanceName,
    cookieSecure,
  };
}
