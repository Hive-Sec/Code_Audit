// Jobs pela API web v1 (KAN-16, fase C): criação em `draft`, gates 1 e 2,
// histórico paginado e detalhe. Sessão, CSRF e erros ficam no cliente.
import { request } from "./client";
import type { JobDetail, JobPage, JobScope } from "./types";

const enc = encodeURIComponent;

/**
 * Cria o job em `draft`. `idempotencyKey` vem de quem envia o formulário:
 * o mesmo envio repetido (ex.: rede caiu) reaproveita a chave e a API devolve
 * o mesmo job em vez de criar outro.
 */
export async function createScanJob(
  projectName: string,
  scope: JobScope,
  idempotencyKey: string,
): Promise<JobDetail> {
  const data = await request<{ job: JobDetail }>(
    `/api/v1/projects/${enc(projectName)}/jobs`,
    {
      method: "POST",
      body: { mode: "scan", scope },
      headers: { "Idempotency-Key": idempotencyKey },
    },
  );
  return data.job;
}

/** Gate 1: `draft → awaiting_confirm`. */
export async function confirmScope(jobId: string): Promise<JobDetail> {
  const data = await request<{ job: JobDetail }>(
    `/api/v1/jobs/${enc(jobId)}/confirm-scope`,
    { method: "POST", body: {} },
  );
  return data.job;
}

/** Gate 2: `awaiting_confirm → queued`. */
export async function confirmRun(jobId: string): Promise<JobDetail> {
  const data = await request<{ job: JobDetail }>(
    `/api/v1/jobs/${enc(jobId)}/confirm-run`,
    { method: "POST", body: {} },
  );
  return data.job;
}

/** Histórico, mais recentes primeiro; `cursor` vem do `nextCursor` anterior. */
export function listJobs(cursor?: string | null): Promise<JobPage> {
  const query = cursor ? `?cursor=${enc(cursor)}` : "";
  return request<JobPage>(`/api/v1/jobs${query}`);
}

export async function getJob(jobId: string): Promise<JobDetail> {
  const data = await request<{ job: JobDetail }>(`/api/v1/jobs/${enc(jobId)}`);
  return data.job;
}
