// Configuração validada na subida: um valor ausente derruba o processo antes de
// aceitar tráfego, em vez de falhar na primeira requisição.
export const CONFIG = Symbol("CONFIG");

export interface AppConfig {
  port: number;
  databaseUrl: string;
  /**
   * Integração GitHub opcional (KAN-111, D-26): desligada por padrão. Só com
   * `HIVE_GITHUB_ENABLED=true` as variáveis GITHUB_* são exigidas; desligada,
   * os campos abaixo ficam `null`.
   */
  githubEnabled: boolean;
  githubWebhookSecret: string | null;
  /** Id numérico da GitHub App (RF-REP-01, KAN-43). */
  githubAppId: string | null;
  /** Chave privada RSA da App, PEM completo (com as quebras de linha). */
  githubAppPrivateKey: string | null;
  /** Chave mestra da evidência curta (RN-32), 64 caracteres hex. */
  evidenceMasterKey: string;
  /**
   * API do runtime (seção 8.3): gRPC sobre HTTP/2, só com certificado de
   * cliente. Opcional (KAN-111): só sobe com `HIVE_RUNTIME_GRPC_ENABLED=true`;
   * desligada, os caminhos TLS ficam `null`.
   */
  runtimeGrpcEnabled: boolean;
  runtimePort: number;
  runtimeTlsCert: string | null;
  runtimeTlsKey: string | null;
  runtimeTlsCa: string | null;
  /** Diretório base dos projetos locais (KAN-111): cada subdiretório é um projeto. */
  projectsDir: string;
  /** Autenticação local (KAN-75): aplicadas só na primeira inicialização. */
  adminUser: string;
  adminPassword: string;
  /** Arquivo com a senha do admin inicial; tem precedência sobre adminPassword. */
  adminPasswordFile: string | null;
  /** Nome do tenant da instância (provisório até o KAN-103). */
  instanceName: string;
  /** `Secure` nos cookies de sessão/CSRF; ligar sempre que houver TLS. */
  cookieSecure: boolean;
  /**
   * KAN-103: créditos (reserva/débito no `credit_ledger`). Desligado por
   * padrão na instância self-hosted: sem venda nem saldo, o limite real é o
   * teto de tokens/turnos por job (src/runner/budget.ts).
   */
  creditsEnabled: boolean;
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

/** Flag booleana estrita: só "true"/"false"; ausente ou vazia vale o padrão. */
function flag(
  value: string | undefined,
  name: string,
  fallback: boolean,
  problems: string[],
): boolean {
  if (value === undefined || value === "") return fallback;
  if (value === "true") return true;
  if (value === "false") return false;
  problems.push(`${name} must be "true" or "false"`);
  return fallback;
}

export function loadConfig(
  env: Record<string, string | undefined> = process.env,
): AppConfig {
  const problems: string[] = [];

  const databaseUrl = env.DATABASE_URL ?? "";
  if (!/^postgres(ql)?:\/\//.test(databaseUrl)) {
    problems.push("DATABASE_URL must be a postgres:// URL");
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

  // KAN-111: GitHub é integração opcional; desligado, nada de GITHUB_* é lido.
  const githubEnabled = flag(
    env.HIVE_GITHUB_ENABLED,
    "HIVE_GITHUB_ENABLED",
    false,
    problems,
  );
  let githubWebhookSecret: string | null = null;
  let githubAppId: string | null = null;
  let githubAppPrivateKey: string | null = null;
  if (githubEnabled) {
    githubWebhookSecret = env.GITHUB_WEBHOOK_SECRET ?? "";
    if (githubWebhookSecret.length < 16) {
      problems.push("GITHUB_WEBHOOK_SECRET must have at least 16 characters");
    }
    githubAppId = env.GITHUB_APP_ID ?? "";
    if (!/^\d+$/.test(githubAppId)) {
      problems.push("GITHUB_APP_ID must be numeric");
    }
    githubAppPrivateKey = env.GITHUB_APP_PRIVATE_KEY ?? "";
    if (
      !githubAppPrivateKey.includes("BEGIN") ||
      !githubAppPrivateKey.includes("PRIVATE KEY")
    ) {
      problems.push("GITHUB_APP_PRIVATE_KEY must be a PEM private key");
    }
  }

  // KAN-111: a API do runtime (gRPC) é opcional. Ligada, o mTLS continua
  // obrigatório: sem certificado de cliente a rota do runtime não sobe.
  const runtimeGrpcEnabled = flag(
    env.HIVE_RUNTIME_GRPC_ENABLED,
    "HIVE_RUNTIME_GRPC_ENABLED",
    false,
    problems,
  );
  const runtimePort = Number(env.RUNTIME_PORT ?? 50051);
  let runtimeTlsCert: string | null = null;
  let runtimeTlsKey: string | null = null;
  let runtimeTlsCa: string | null = null;
  if (runtimeGrpcEnabled) {
    if (
      !Number.isInteger(runtimePort) ||
      runtimePort < 1 ||
      runtimePort > 65535
    ) {
      problems.push("RUNTIME_PORT must be an integer between 1 and 65535");
    }
    runtimeTlsCert = required(
      env.RUNTIME_TLS_CERT,
      "RUNTIME_TLS_CERT",
      problems,
    );
    runtimeTlsKey = required(env.RUNTIME_TLS_KEY, "RUNTIME_TLS_KEY", problems);
    runtimeTlsCa = required(env.RUNTIME_TLS_CA, "RUNTIME_TLS_CA", problems);
  }

  // KAN-111: código auditado vem de diretório do host montado só leitura.
  const projectsDir = env.HIVE_PROJECTS_DIR || "/projects";

  // KAN-75: nada aqui é obrigatório; os padrões seguem o Grafana (admin/admin).
  const adminUser = env.HIVE_ADMIN_USER || "admin";
  const adminPassword = env.HIVE_ADMIN_PASSWORD || "admin";
  const adminPasswordFile = env.HIVE_ADMIN_PASSWORD__FILE || null;
  const instanceName = env.HIVE_INSTANCE_NAME || "default";
  const cookieSecure = env.HIVE_COOKIE_SECURE === "true";
  const creditsEnabled = flag(
    env.HIVE_CREDITS_ENABLED,
    "HIVE_CREDITS_ENABLED",
    false,
    problems,
  );

  // Lista todos os problemas de uma vez, sem ecoar os valores (podem ser segredos).
  if (problems.length > 0) {
    throw new Error(`invalid configuration: ${problems.join("; ")}`);
  }
  return {
    port,
    databaseUrl,
    githubEnabled,
    githubWebhookSecret,
    githubAppId,
    githubAppPrivateKey,
    evidenceMasterKey,
    runtimeGrpcEnabled,
    runtimePort,
    runtimeTlsCert,
    runtimeTlsKey,
    runtimeTlsCa,
    projectsDir,
    adminUser,
    adminPassword,
    adminPasswordFile,
    instanceName,
    cookieSecure,
    creditsEnabled,
  };
}
