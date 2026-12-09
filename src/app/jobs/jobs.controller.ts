/**
 * Rotas de job do console (KAN-95 parte 2, KAN-103). Todas exigem sessão;
 * mutações exigem também o CSRF (double submit). O corpo é validado à mão
 * (`unknown` → listas fechadas) para nenhum texto livre chegar ao agente
 * (RF-CON-06) e para o erro sair no formato `{ error: { code, message } }`.
 */
import {
  Body,
  Controller,
  Get,
  Headers,
  HttpCode,
  HttpStatus,
  Inject,
  Param,
  Post,
  Query,
  Req,
  Res,
  UseFilters,
  UseGuards,
} from "@nestjs/common";
import type { Response } from "express";
import type { Transaction } from "kysely";
import { bandForSize } from "../../runner/budget";
import { ApiError, ApiErrorFilter, invalidRequest } from "../auth/api-error";
import { type AuthRequest, CsrfGuard, SessionGuard } from "../auth/guards";
import { LocalAuthService } from "../auth/local-auth.service";
import { type AppConfig, CONFIG } from "../config/config";
import { InsufficientCredits } from "../credits/ledger";
import { type Database, TenantTx } from "../database/database";
import { ProjectError, projectSummary } from "../projects/projects";
import {
  type ControlResult,
  JobFinished,
  JobNotFound,
  cancelJob,
  resumeJob,
} from "./control";
import {
  InvalidCursor,
  JOBS_PAGE_DEFAULT,
  JOBS_PAGE_MAX,
  type JobActor,
  type JobDetail,
  confirmRun,
  confirmScope,
  createScanJob,
  getJob,
  isJobId,
  listJobs,
} from "./jobs.service";
import { ScopeError, parseCreateJobBody } from "./scope";
import { InvalidTransition } from "./state";

const IDEMPOTENCY_KEY = /^[\x21-\x7e]{1,64}$/;

/** Erros de domínio → resposta padrão; o resto segue para o filtro (500). */
function toApiError(e: unknown): unknown {
  if (e instanceof JobNotFound) {
    return new ApiError(HttpStatus.NOT_FOUND, "job_not_found", "job not found");
  }
  if (e instanceof JobFinished) {
    return new ApiError(
      HttpStatus.CONFLICT,
      "job_finished",
      `job already finished: ${e.status}`,
    );
  }
  if (e instanceof InvalidTransition) {
    return new ApiError(HttpStatus.CONFLICT, "invalid_transition", e.message);
  }
  if (e instanceof InsufficientCredits) {
    return new ApiError(
      HttpStatus.PAYMENT_REQUIRED,
      "insufficient_credits",
      "insufficient credits to queue the job",
    );
  }
  if (e instanceof ScopeError) return invalidRequest(e.message);
  if (e instanceof InvalidCursor) return invalidRequest("invalid cursor");
  if (e instanceof ProjectError) {
    if (e.code === "invalid_project_name") {
      return invalidRequest("invalid project name");
    }
    // Fora do diretório base ou diretório ausente: mesma resposta que
    // inexistente, sem dizer para onde o link aponta.
    return new ApiError(
      HttpStatus.NOT_FOUND,
      "project_not_found",
      "project not found",
    );
  }
  return e;
}

function parseLimit(raw: string | undefined): number {
  if (raw === undefined || raw === "") return JOBS_PAGE_DEFAULT;
  if (!/^[1-9]\d{0,2}$/.test(raw) || Number(raw) > JOBS_PAGE_MAX) {
    throw invalidRequest(`limit must be an integer from 1 to ${JOBS_PAGE_MAX}`);
  }
  return Number(raw);
}

@Controller("api/v1")
@UseFilters(ApiErrorFilter)
@UseGuards(SessionGuard)
export class JobsController {
  constructor(
    @Inject(CONFIG) private readonly config: AppConfig,
    @Inject(TenantTx) private readonly tx: TenantTx,
    @Inject(LocalAuthService) private readonly auth: LocalAuthService,
  ) {}

  private async actor(req: AuthRequest): Promise<JobActor> {
    if (!req.auth) {
      throw new ApiError(
        HttpStatus.UNAUTHORIZED,
        "unauthenticated",
        "authentication required",
      );
    }
    return {
      tenantId: await this.auth.instanceTenantId(),
      userId: req.auth.id,
      creditsEnabled: this.config.creditsEnabled,
    };
  }

  private async run<T>(
    req: AuthRequest,
    fn: (trx: Transaction<Database>, actor: JobActor) => Promise<T>,
  ): Promise<T> {
    const actor = await this.actor(req);
    try {
      return await this.tx.run(actor.tenantId, (trx) => fn(trx, actor));
    } catch (e) {
      throw toApiError(e);
    }
  }

  @Post("projects/:name/jobs")
  @UseGuards(CsrfGuard)
  async create(
    @Param("name") name: string,
    @Body() body: unknown,
    @Headers("idempotency-key") rawKey: string | undefined,
    @Req() req: AuthRequest,
    @Res({ passthrough: true }) res: Response,
  ): Promise<{ job: JobDetail }> {
    let input: ReturnType<typeof parseCreateJobBody>;
    let band: ReturnType<typeof bandForSize>;
    try {
      if (rawKey !== undefined && !IDEMPOTENCY_KEY.test(rawKey)) {
        throw invalidRequest(
          "Idempotency-Key must be 1 to 64 printable ASCII characters",
        );
      }
      input = parseCreateJobBody(body);
      // Ocultos ficam fora da listagem; também não viram job.
      if (name.startsWith(".")) {
        throw new ProjectError("invalid_project_name", "invalid project name");
      }
      const project = await projectSummary(this.config.projectsDir, name);
      band = bandForSize(project.sizeBytes);
    } catch (e) {
      throw toApiError(e);
    }
    if (!band) {
      // RN-08: acima da maior faixa o job é recusado com explicação.
      throw new ApiError(
        HttpStatus.BAD_REQUEST,
        "project_too_large",
        "project exceeds the largest repository band",
      );
    }
    const repositoryBand = band;
    const { job, created } = await this.run(req, (trx, actor) =>
      createScanJob(trx, actor, {
        projectName: name,
        scope: input.scope,
        band: repositoryBand,
        idempotencyKey: rawKey,
      }),
    );
    res.status(created ? HttpStatus.CREATED : HttpStatus.OK);
    return { job };
  }

  @Post("jobs/:id/confirm-scope")
  @HttpCode(200)
  @UseGuards(CsrfGuard)
  async confirmScope(@Param("id") id: string, @Req() req: AuthRequest) {
    return {
      job: await this.run(req, (trx, actor) => confirmScope(trx, actor, id)),
    };
  }

  @Post("jobs/:id/confirm-run")
  @HttpCode(200)
  @UseGuards(CsrfGuard)
  async confirmRun(@Param("id") id: string, @Req() req: AuthRequest) {
    return {
      job: await this.run(req, (trx, actor) => confirmRun(trx, actor, id)),
    };
  }

  @Post("jobs/:id/cancel")
  @HttpCode(200)
  @UseGuards(CsrfGuard)
  async cancel(@Param("id") id: string, @Req() req: AuthRequest) {
    return this.control(req, id, cancelJob);
  }

  @Post("jobs/:id/resume")
  @HttpCode(200)
  @UseGuards(CsrfGuard)
  async resume(@Param("id") id: string, @Req() req: AuthRequest) {
    return this.control(req, id, resumeJob);
  }

  private async control(
    req: AuthRequest,
    id: string,
    action: typeof cancelJob,
  ): Promise<{ job: JobDetail }> {
    return {
      job: await this.run(req, async (trx, actor) => {
        // id fora do formato não chega ao banco (uuid inválido seria 500).
        if (!isJobId(id)) throw new JobNotFound(id);
        const done: ControlResult = await action(
          trx,
          {
            tenantId: actor.tenantId,
            actorId: actor.userId,
            actorType: "user",
            creditsEnabled: actor.creditsEnabled,
          },
          { jobId: id },
        );
        return getJob(trx, actor.tenantId, done.jobId);
      }),
    };
  }

  @Get("jobs")
  async list(
    @Query("cursor") cursor: string | undefined,
    @Query("limit") limit: string | undefined,
    @Req() req: AuthRequest,
  ) {
    if (cursor !== undefined && typeof cursor !== "string") {
      throw invalidRequest("invalid cursor");
    }
    if (limit !== undefined && typeof limit !== "string") {
      throw invalidRequest("invalid limit");
    }
    const page = { cursor: cursor || undefined, limit: parseLimit(limit) };
    return this.run(req, (trx, actor) => listJobs(trx, actor.tenantId, page));
  }

  @Get("jobs/:id")
  async get(@Param("id") id: string, @Req() req: AuthRequest) {
    return {
      job: await this.run(req, (trx, actor) => getJob(trx, actor.tenantId, id)),
    };
  }
}
