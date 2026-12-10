// Fluxo de criação do Review (KAN-16, fase C), separado da tela para testar
// sem DOM: criar (draft) → gate 1 (confirmar escopo) → gate 2 (confirmar
// execução) → /jobs/:id. Nenhum passo avança sozinho: cada chamada à API sai
// de uma função chamada pelo clique do usuário.
import { ApiError } from "../api/client";
import { confirmRun, confirmScope, createScanJob, getJob } from "../api/jobs";
import type { JobDetail, JobScope } from "../api/types";
import { en } from "../i18n/en";
import { type ScopeErrors, type ScopeForm, validateScopeForm } from "./scope";

export type ReviewStep =
  | { kind: "configure" }
  | { kind: "scope"; job: JobDetail }
  | { kind: "run"; job: JobDetail }
  | { kind: "done"; job: JobDetail };

/** Passo da tela conforme o estado do job (ex.: depois de recarregar). */
export function stepForJob(job: JobDetail): ReviewStep {
  if (job.status === "draft") return { kind: "scope", job };
  if (job.status === "awaiting_confirm") return { kind: "run", job };
  return { kind: "done", job };
}

/**
 * Teto de execução por faixa, copiado de BAND_LIMITS em src/runner/budget.ts
 * (a API ainda não devolve o teto no JobDetail). Faixa desconhecida → `null`
 * e a tela diz que o servidor define o teto.
 */
export const BAND_CEILING: Readonly<
  Record<string, { maxTokens: number; maxTurns: number }>
> = {
  small: { maxTokens: 50_000, maxTurns: 15 },
  medium: { maxTokens: 150_000, maxTurns: 35 },
  large: { maxTokens: 400_000, maxTurns: 60 },
};

export function bandCeiling(
  band: string,
): { maxTokens: number; maxTurns: number } | null {
  return Object.hasOwn(BAND_CEILING, band)
    ? (BAND_CEILING[band] ?? null)
    : null;
}

export function jobPath(jobId: string): string {
  return `/jobs/${encodeURIComponent(jobId)}`;
}

/**
 * Chave de idempotência por envio de formulário: o reenvio do MESMO
 * formulário (mesmo projeto e escopo, ex.: depois de erro de rede) reaproveita
 * a chave; qualquer mudança no formulário, ou um job criado com sucesso,
 * gera uma chave nova no próximo envio.
 */
export class SubmissionKey {
  private current: { fingerprint: string; key: string } | null = null;

  constructor(
    private readonly newKey: () => string = () => crypto.randomUUID(),
  ) {}

  keyFor(projectName: string, scope: JobScope): string {
    const fingerprint = JSON.stringify([projectName, scope]);
    if (this.current?.fingerprint !== fingerprint) {
      this.current = { fingerprint, key: this.newKey() };
    }
    return this.current.key;
  }

  /** Depois do sucesso: um novo envio é um novo job. */
  reset(): void {
    this.current = null;
  }
}

export type CreateOutcome =
  | { ok: true; step: ReviewStep }
  | { ok: false; errors: ScopeErrors };

/** "Create review": valida no cliente e cria o job em `draft`. */
export async function submitReview(
  projectName: string,
  form: ScopeForm,
  keys: SubmissionKey,
): Promise<CreateOutcome> {
  const validation = validateScopeForm(form);
  if (!validation.ok) return { ok: false, errors: validation.errors };
  const job = await createScanJob(
    projectName,
    validation.scope,
    keys.keyFor(projectName, validation.scope),
  );
  keys.reset();
  return { ok: true, step: stepForJob(job) };
}

/** Gate 1, só pelo clique em "Confirm scope". */
export async function approveScope(job: JobDetail): Promise<ReviewStep> {
  return stepForJob(await confirmScope(job.id));
}

/** Gate 2, só pelo clique em "Start review". */
export async function approveRun(job: JobDetail): Promise<ReviewStep> {
  return stepForJob(await confirmRun(job.id));
}

/** Depois de um 409: relê o job para mostrar o passo real. */
export async function reloadReview(jobId: string): Promise<ReviewStep> {
  return stepForJob(await getJob(jobId));
}

export interface ReviewError {
  message: string;
  /** 409: o job mudou de estado; a tela oferece recarregar. */
  conflict: boolean;
}

export function reviewErrorMessage(error: unknown): ReviewError {
  const t = en.review.errors;
  if (error instanceof ApiError) {
    if (error.status === 409) {
      return { message: `${t.conflict} (${error.message})`, conflict: true };
    }
    // 400: regra de escopo, projeto grande demais ou nome inválido — a
    // mensagem da API já é em inglês e não contém dado sensível.
    if (error.status === 400) {
      return { message: `${t.invalid} ${error.message}`, conflict: false };
    }
    if (error.status === 404) return { message: t.notFound, conflict: false };
    if (error.status === 402) {
      return { message: t.insufficientCredits, conflict: false };
    }
  }
  return { message: t.generic, conflict: false };
}
