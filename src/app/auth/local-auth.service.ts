/**
 * Autenticação local por usuário e senha (KAN-75, modelo Grafana).
 *
 * Instância de um único dono: toda ação de autenticação grava na trilha do
 * tenant da instância (audit_events exige tenant_id). PROVISÓRIO até o
 * KAN-103 formalizar o modelo de instância/tenant: hoje o tenant da instância
 * é o mais antigo da tabela, criado na primeira inicialização se não houver.
 *
 * `users`, `operator_sessions` e `login_attempts` não têm RLS (identidade da
 * plataforma); mesmo assim tudo roda dentro de `TenantTx.run` porque a trilha
 * de auditoria tem RLS forçada.
 */
import { readFileSync } from "node:fs";
import { isIP } from "node:net";
import { HttpStatus, Inject, Injectable } from "@nestjs/common";
import { type Kysely, type Transaction, sql } from "kysely";
import { appendAudit } from "../audit/audit.repository";
import { type AppConfig, CONFIG } from "../config/config";
import { DB, type Database, TenantTx } from "../database/database";
import { logEvent } from "../observability/log";
import { ApiError } from "./api-error";
import {
  DEFAULT_ADMIN_PASSWORD,
  PASSWORD_POLICY_MESSAGES,
  burnPasswordVerify,
  checkPasswordPolicy,
  hashPassword,
  trimSecretFile,
  verifyPassword,
} from "./password";
import {
  createOperatorSession,
  revokeOperatorSession,
  revokeOperatorSessions,
  validateOperatorSession,
} from "./session.repository";

export const SESSION_TTL_MS = 12 * 60 * 60 * 1000;
export const LOGIN_MAX_FAILURES = 5;
export const LOGIN_WINDOW_MINUTES = 15;
const USERNAME = /^[A-Za-z0-9._@-]{1,64}$/;

export type Role = "admin" | "member";

export interface AuthUser {
  id: string;
  username: string;
  role: Role;
  mustChangePassword: boolean;
}

export interface UserView extends AuthUser {
  disabled: boolean;
  createdAt: string;
}

type Tx = Transaction<Database>;

// ---------------------------------------------------------------------------
// Inicialização da instância
// ---------------------------------------------------------------------------

/** Senha efetiva do admin inicial: o arquivo (`__FILE`) tem precedência. */
export function resolveInitialAdminPassword(
  config: Pick<AppConfig, "adminPassword" | "adminPasswordFile">,
): string {
  if (config.adminPasswordFile) {
    return trimSecretFile(readFileSync(config.adminPasswordFile, "utf8"));
  }
  return config.adminPassword;
}

/** Tenant da instância (o mais antigo), ou `null` se ainda não existe. */
export async function findInstanceTenant(
  db: Kysely<Database>,
): Promise<string | null> {
  const row = await db
    .selectFrom("tenants")
    .select("id")
    .orderBy("created_at", "asc")
    .orderBy("id", "asc")
    .limit(1)
    .executeTakeFirst();
  return row?.id ?? null;
}

async function ensureInstanceTenant(
  db: Kysely<Database>,
  name: string,
): Promise<string> {
  return db.transaction().execute(async (trx) => {
    // Duas instâncias subindo juntas não criam dois tenants.
    await sql`select pg_advisory_xact_lock(hashtextextended('hive_instance_tenant', 0))`.execute(
      trx,
    );
    const existing = await trx
      .selectFrom("tenants")
      .select("id")
      .orderBy("created_at", "asc")
      .orderBy("id", "asc")
      .limit(1)
      .executeTakeFirst();
    if (existing) return existing.id;
    const id = crypto.randomUUID();
    await trx
      .insertInto("tenants")
      .values({ id, name, status: "active", key_ref: null, quotas: {} })
      .execute();
    return id;
  });
}

export interface BootstrapResult {
  tenantId: string;
  createdAdmin: boolean;
}

/**
 * Primeira inicialização: cria o tenant da instância e o admin inicial, só se
 * não houver nenhum usuário com senha. Depois disso as variáveis
 * HIVE_ADMIN_* não mudam nada. A cada inicialização avisa no log se algum
 * admin ativo ainda usa a senha padrão.
 */
export async function bootstrapLocalAuth(
  db: Kysely<Database>,
  tenantTx: TenantTx,
  config: Pick<
    AppConfig,
    "adminUser" | "adminPassword" | "adminPasswordFile" | "instanceName"
  >,
): Promise<BootstrapResult> {
  const tenantId = await ensureInstanceTenant(db, config.instanceName);
  const createdAdmin = await tenantTx.run(tenantId, async (tx) => {
    await sql`select pg_advisory_xact_lock(hashtextextended('hive_initial_admin', 0))`.execute(
      tx,
    );
    const anyLocal = await tx
      .selectFrom("users")
      .select("id")
      .where("password_hash", "is not", null)
      .limit(1)
      .executeTakeFirst();
    if (anyLocal) return false;
    const id = crypto.randomUUID();
    await tx
      .insertInto("users")
      .values({
        id,
        github_id: null,
        login: config.adminUser,
        email: null,
        password_hash: await hashPassword(resolveInitialAdminPassword(config)),
        role: "admin",
        must_change_password: true,
        disabled_at: null,
      })
      .execute();
    await appendAudit(
      tx,
      { tenantId },
      {
        actor_type: "system",
        action: "create_initial_admin",
        target: id,
        params: { username: config.adminUser },
      },
    );
    return true;
  });

  const admins = await db
    .selectFrom("users")
    .select(["login", "password_hash"])
    .where("role", "=", "admin")
    .where("disabled_at", "is", null)
    .where("password_hash", "is not", null)
    .execute();
  for (const admin of admins) {
    if (await verifyPassword(DEFAULT_ADMIN_PASSWORD, admin.password_hash)) {
      logEvent("warn", "admin user still uses the default password", {
        username: admin.login,
      });
    }
  }
  return { tenantId, createdAdmin };
}

// ---------------------------------------------------------------------------
// Recuperação pela linha de comando (scripts/admin-reset-password.ts)
// ---------------------------------------------------------------------------

/**
 * Grava a nova senha, exige troca no próximo login e derruba todas as
 * sessões. Lança erro com mensagem fixa (sem a senha) se algo não bater.
 */
export async function resetPasswordFromCli(
  db: Kysely<Database>,
  tenantTx: TenantTx,
  username: string,
  password: string,
): Promise<void> {
  const tenantId = await findInstanceTenant(db);
  if (!tenantId) throw new Error("instance is not initialized");
  await tenantTx.run(tenantId, async (tx) => {
    const user = await tx
      .selectFrom("users")
      .select(["id", "login"])
      .where("login", "=", username)
      .where("password_hash", "is not", null)
      .executeTakeFirst();
    if (!user) throw new Error("local user not found");
    const violation = checkPasswordPolicy(password, user.login);
    if (violation) throw new Error(PASSWORD_POLICY_MESSAGES[violation]);
    await tx
      .updateTable("users")
      .set({
        password_hash: await hashPassword(password),
        must_change_password: true,
      })
      .where("id", "=", user.id)
      .execute();
    await revokeOperatorSessions(tx, user.id);
    await appendAudit(
      tx,
      { tenantId },
      {
        actor_type: "system",
        action: "reset_password",
        target: user.id,
        params: { username: user.login, via: "cli" },
      },
    );
  });
}

// ---------------------------------------------------------------------------
// Serviço HTTP
// ---------------------------------------------------------------------------

export type LoginOutcome =
  | { kind: "ok"; user: AuthUser; token: string; expiresAt: Date }
  | { kind: "invalid" }
  | { kind: "throttled" };

interface UserRow {
  id: string;
  login: string;
  role: Role;
  must_change_password: boolean;
  disabled_at: Date | null;
  created_at: Date;
}

const USER_COLUMNS = [
  "id",
  "login",
  "role",
  "must_change_password",
  "disabled_at",
  "created_at",
] as const;

const toAuthUser = (u: UserRow): AuthUser => ({
  id: u.id,
  username: u.login,
  role: u.role,
  mustChangePassword: u.must_change_password,
});

const toView = (u: UserRow): UserView => ({
  ...toAuthUser(u),
  disabled: u.disabled_at !== null,
  createdAt: u.created_at.toISOString(),
});

/** IP só entra no banco (`inet`) se for um endereço válido. */
export function normalizeIp(ip: string | undefined | null): string | null {
  if (!ip) return null;
  return isIP(ip) ? ip : null;
}

const weakPassword = (violation: keyof typeof PASSWORD_POLICY_MESSAGES) =>
  new ApiError(
    HttpStatus.BAD_REQUEST,
    "weak_password",
    PASSWORD_POLICY_MESSAGES[violation],
  );

@Injectable()
export class LocalAuthService {
  private tenantId: string | undefined;

  constructor(
    @Inject(DB) private readonly db: Kysely<Database>,
    @Inject(TenantTx) private readonly tenantTx: TenantTx,
    @Inject(CONFIG) private readonly config: AppConfig,
  ) {}

  /** Chamado pelo main.ts antes de aceitar tráfego. */
  async bootstrap(): Promise<BootstrapResult> {
    const result = await bootstrapLocalAuth(
      this.db,
      this.tenantTx,
      this.config,
    );
    this.tenantId = result.tenantId;
    return result;
  }

  /** Tenant da instância (único no modo self-hosted); 503 antes do bootstrap. */
  async instanceTenantId(): Promise<string> {
    if (!this.tenantId) {
      const found = await findInstanceTenant(this.db);
      if (!found) {
        throw new ApiError(
          HttpStatus.SERVICE_UNAVAILABLE,
          "not_initialized",
          "instance is not initialized",
        );
      }
      this.tenantId = found;
    }
    return this.tenantId;
  }

  private async run<T>(fn: (tx: Tx, tenantId: string) => Promise<T>) {
    const tenantId = await this.instanceTenantId();
    return this.tenantTx.run(tenantId, (tx) => fn(tx, tenantId));
  }

  async login(
    username: string,
    password: string,
    meta: { ip: string | null; userAgent: string | null },
  ): Promise<LoginOutcome> {
    return this.run(async (tx, tenantId) => {
      // Serializa tentativas do mesmo usuário + IP: sem isso, N requisições
      // paralelas passariam todas pela contagem antes de qualquer gravação.
      await sql`select pg_advisory_xact_lock(hashtextextended(${`login:${username}\n${meta.ip ?? ""}`}, 0))`.execute(
        tx,
      );
      // Só falhas entram em login_attempts; um sucesso não apaga o histórico,
      // as falhas antigas só deixam de contar quando saem da janela.
      const { failures } = await tx
        .selectFrom("login_attempts")
        .select((eb) => eb.fn.countAll<string>().as("failures"))
        .where("username", "=", username)
        .where(sql<boolean>`ip is not distinct from ${meta.ip}::inet`)
        .where(
          "created_at",
          ">",
          sql<Date>`now() - interval '1 minute' * ${LOGIN_WINDOW_MINUTES}::int`,
        )
        .executeTakeFirstOrThrow();
      if (Number(failures) >= LOGIN_MAX_FAILURES) return { kind: "throttled" };

      const row = await tx
        .selectFrom("users")
        .select([...USER_COLUMNS, "password_hash"])
        .where("login", "=", username)
        .where("password_hash", "is not", null)
        .executeTakeFirst();
      let ok = false;
      if (row) ok = await verifyPassword(password, row.password_hash);
      else await burnPasswordVerify(password);

      if (!row || !ok || row.disabled_at !== null) {
        await tx
          .insertInto("login_attempts")
          .values({ username, ip: meta.ip })
          .execute();
        await appendAudit(
          tx,
          { tenantId },
          {
            actor_type: "user",
            actor_id: null,
            action: "login_failed",
            target: tenantId,
            params: { username, ip: meta.ip },
          },
        );
        return { kind: "invalid" };
      }

      const session = await createOperatorSession(
        tx,
        tenantId,
        row.id,
        SESSION_TTL_MS,
        { ip: meta.ip, userAgent: meta.userAgent, actorType: "user" },
      );
      return {
        kind: "ok",
        user: toAuthUser(row as UserRow),
        token: session.token,
        expiresAt: session.expiresAt,
      };
    });
  }

  /** Usuário dono do token de sessão, ou `null` (sessão inválida, desativado). */
  async authenticate(token: string): Promise<AuthUser | null> {
    return this.run(async (tx) => {
      const userId = await validateOperatorSession(tx, token);
      if (!userId) return null;
      const row = await tx
        .selectFrom("users")
        .select(USER_COLUMNS)
        .where("id", "=", userId)
        .where("password_hash", "is not", null)
        .executeTakeFirst();
      if (!row || row.disabled_at !== null) return null;
      return toAuthUser(row as UserRow);
    });
  }

  async logout(token: string | undefined): Promise<void> {
    if (!token) return;
    await this.run(async (tx, tenantId) => {
      const userId = await validateOperatorSession(tx, token);
      if (!userId) return;
      await revokeOperatorSession(tx, token);
      await appendAudit(
        tx,
        { tenantId },
        {
          actor_type: "user",
          actor_id: userId,
          action: "logout",
          target: tenantId,
        },
      );
    });
  }

  async me(user: AuthUser) {
    let defaultPasswordInUse = false;
    if (user.role === "admin") {
      const row = await this.run((tx) =>
        tx
          .selectFrom("users")
          .select("password_hash")
          .where("id", "=", user.id)
          .executeTakeFirst(),
      );
      defaultPasswordInUse = await verifyPassword(
        DEFAULT_ADMIN_PASSWORD,
        row?.password_hash ?? null,
      );
    }
    return {
      id: user.id,
      username: user.username,
      role: user.role,
      mustChangePassword: user.mustChangePassword,
      defaultPasswordInUse,
    };
  }

  async changePassword(
    user: AuthUser,
    sessionToken: string,
    currentPassword: string,
    newPassword: string,
  ): Promise<void> {
    await this.run(async (tx, tenantId) => {
      const row = await tx
        .selectFrom("users")
        .select("password_hash")
        .where("id", "=", user.id)
        .forUpdate()
        .executeTakeFirst();
      const hash = row?.password_hash ?? null;
      if (!(await verifyPassword(currentPassword, hash))) {
        throw new ApiError(
          HttpStatus.BAD_REQUEST,
          "invalid_current_password",
          "current password is incorrect",
        );
      }
      const violation = checkPasswordPolicy(newPassword, user.username);
      if (violation) throw weakPassword(violation);
      await tx
        .updateTable("users")
        .set({
          password_hash: await hashPassword(newPassword),
          must_change_password: false,
        })
        .where("id", "=", user.id)
        .execute();
      await revokeOperatorSessions(tx, user.id, { exceptToken: sessionToken });
      await appendAudit(
        tx,
        { tenantId },
        {
          actor_type: "user",
          actor_id: user.id,
          action: "change_password",
          target: user.id,
        },
      );
    });
  }

  async listUsers(): Promise<UserView[]> {
    const rows = await this.run((tx) =>
      tx
        .selectFrom("users")
        .select(USER_COLUMNS)
        .orderBy("created_at", "asc")
        .orderBy("login", "asc")
        .execute(),
    );
    return rows.map((r) => toView(r as UserRow));
  }

  async createUser(
    actor: AuthUser,
    input: { username: string; role: Role; temporaryPassword: string },
  ): Promise<UserView> {
    if (!USERNAME.test(input.username)) {
      throw new ApiError(
        HttpStatus.BAD_REQUEST,
        "invalid_request",
        "username must be 1-64 characters: letters, digits, '.', '_', '@' or '-'",
      );
    }
    const violation = checkPasswordPolicy(
      input.temporaryPassword,
      input.username,
    );
    if (violation) throw weakPassword(violation);
    const passwordHash = await hashPassword(input.temporaryPassword);
    return this.run(async (tx, tenantId) => {
      const taken = await tx
        .selectFrom("users")
        .select("id")
        .where("login", "=", input.username)
        .where("password_hash", "is not", null)
        .executeTakeFirst();
      if (taken) {
        throw new ApiError(
          HttpStatus.CONFLICT,
          "username_taken",
          "username is already in use",
        );
      }
      const row = await tx
        .insertInto("users")
        .values({
          id: crypto.randomUUID(),
          github_id: null,
          login: input.username,
          email: null,
          password_hash: passwordHash,
          role: input.role,
          must_change_password: true,
          disabled_at: null,
        })
        .returning(USER_COLUMNS)
        .executeTakeFirstOrThrow();
      await appendAudit(
        tx,
        { tenantId },
        {
          actor_type: "user",
          actor_id: actor.id,
          action: "create_user",
          target: row.id,
          params: { username: input.username, role: input.role },
        },
      );
      return toView(row as UserRow);
    });
  }

  async updateUser(
    actor: AuthUser,
    id: string,
    patch: { role?: Role; disabled?: boolean; temporaryPassword?: string },
  ): Promise<UserView> {
    return this.run(async (tx, tenantId) => {
      // Serializa mudanças de papel/estado: duas requisições simultâneas não
      // podem, cada uma, achar que "ainda sobra outro admin".
      await sql`select pg_advisory_xact_lock(hashtextextended('hive_users_admins', 0))`.execute(
        tx,
      );
      const target = await tx
        .selectFrom("users")
        .select([...USER_COLUMNS, "password_hash"])
        .where("id", "=", id)
        .executeTakeFirst();
      if (!target) {
        throw new ApiError(HttpStatus.NOT_FOUND, "not_found", "user not found");
      }
      const activeAdmin =
        target.role === "admin" &&
        target.disabled_at === null &&
        target.password_hash !== null;
      const losesAdmin =
        activeAdmin && (patch.role === "member" || patch.disabled === true);
      if (losesAdmin) {
        const other = await tx
          .selectFrom("users")
          .select("id")
          .where("id", "!=", id)
          .where("role", "=", "admin")
          .where("disabled_at", "is", null)
          .where("password_hash", "is not", null)
          .limit(1)
          .executeTakeFirst();
        if (!other) {
          throw new ApiError(
            HttpStatus.CONFLICT,
            "last_admin",
            "the last active admin cannot be demoted or disabled",
          );
        }
      }
      let passwordHash: string | undefined;
      if (patch.temporaryPassword !== undefined) {
        const violation = checkPasswordPolicy(
          patch.temporaryPassword,
          target.login,
        );
        if (violation) throw weakPassword(violation);
        passwordHash = await hashPassword(patch.temporaryPassword);
      }

      let disabledAt = target.disabled_at;
      if (patch.disabled === true) disabledAt ??= new Date();
      if (patch.disabled === false) disabledAt = null;

      const row = await tx
        .updateTable("users")
        .set({
          role: patch.role ?? target.role,
          disabled_at: disabledAt,
          ...(passwordHash !== undefined
            ? { password_hash: passwordHash, must_change_password: true }
            : {}),
        })
        .where("id", "=", id)
        .returning(USER_COLUMNS)
        .executeTakeFirstOrThrow();
      // Desativar ou trocar a senha derruba as sessões abertas do usuário.
      if (patch.disabled === true || passwordHash !== undefined) {
        await revokeOperatorSessions(tx, id);
      }
      await appendAudit(
        tx,
        { tenantId },
        {
          actor_type: "user",
          actor_id: actor.id,
          action: "update_user",
          target: id,
          params: {
            role: patch.role ?? null,
            disabled: patch.disabled ?? null,
            password_reset: passwordHash !== undefined,
          },
        },
      );
      return toView(row as UserRow);
    });
  }
}
