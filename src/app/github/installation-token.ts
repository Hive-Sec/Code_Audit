/**
 * Token de instalação da GitHub App, restrito a um repositório (RF-REP-01,
 * KAN-43). Conecta o repositório que o FETCH (src/runner/fetch.ts) vai
 * clonar com um token de leitura — nunca de escrita: permissão de escrita
 * em conteúdo é exclusiva do publisher (F2), conforme D-11. Esse limite é
 * imposto aqui mesmo, não só documentado, porque este é o único lugar do
 * código que pede token de leitura à API do GitHub.
 */

export class InstallationTokenError extends Error {
  constructor(
    message: string,
    readonly code: string,
  ) {
    super(message);
    this.name = "InstallationTokenError";
  }
}

/** Único conjunto de permissões que este módulo pode pedir. */
export const READ_ONLY_PERMISSIONS = {
  contents: "read",
  metadata: "read",
} as const;

export interface InstallationTokenRequest {
  installationId: string;
  /** Id numérico do repositório no GitHub; o token não alcança nenhum outro. */
  repositoryId: number;
}

export interface InstallationTokenResult {
  token: string;
  expiresAt: Date;
}

export interface GithubAccessTokenResponse {
  status: number;
  json: Record<string, unknown>;
}

export interface InstallationTokenDeps {
  /** JWT da App já assinado (app-jwt.ts); isolado para o teste trocar por um stub fixo. */
  signAppJwt: () => string;
  requestAccessToken: (
    appJwt: string,
    installationId: string,
    body: { repository_ids: number[]; permissions: Record<string, string> },
  ) => Promise<GithubAccessTokenResponse>;
}

/**
 * Garante em runtime que nenhuma permissão pedida é de escrita — defesa a
 * mais além do literal `READ_ONLY_PERMISSIONS`, para o caso de alguém um
 * dia parametrizar isto e esquecer o critério de aceite do D-11.
 */
function assertReadOnly(permissions: Record<string, string>): void {
  for (const [scope, level] of Object.entries(permissions)) {
    if (level !== "read") {
      throw new InstallationTokenError(
        `permission ${scope} must be read-only, got ${level}`,
        "installation_token_write_denied",
      );
    }
  }
}

/** Pede ao GitHub um token de instalação restrito a um único repositório. */
export async function mintInstallationToken(
  req: InstallationTokenRequest,
  deps: InstallationTokenDeps,
): Promise<InstallationTokenResult> {
  assertReadOnly(READ_ONLY_PERMISSIONS);

  const appJwt = deps.signAppJwt();
  const { status, json } = await deps.requestAccessToken(
    appJwt,
    req.installationId,
    {
      repository_ids: [req.repositoryId],
      permissions: READ_ONLY_PERMISSIONS,
    },
  );

  if (status !== 201 || typeof json.token !== "string") {
    throw new InstallationTokenError(
      "github denied the installation token request",
      "installation_token_denied",
    );
  }
  const expiresAt = new Date(String(json.expires_at ?? ""));
  if (Number.isNaN(expiresAt.getTime())) {
    throw new InstallationTokenError(
      "github response is missing a valid expires_at",
      "installation_token_invalid_response",
    );
  }
  return { token: json.token, expiresAt };
}
