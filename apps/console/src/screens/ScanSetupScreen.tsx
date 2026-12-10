import { useEffect, useRef, useState } from "react";
import { Link, useNavigate, useParams } from "react-router";
import { listProjects } from "../api/projects";
import type { JobDetail, Project } from "../api/types";
import { en } from "../i18n/en";
import { formatBytes, shortCommit } from "../utils/projects";
import {
  type ReviewError,
  type ReviewStep,
  SubmissionKey,
  approveRun,
  approveScope,
  bandCeiling,
  jobPath,
  reloadReview,
  reviewErrorMessage,
  submitReview,
} from "../utils/review-flow";
import { type ScopeErrors, type ScopeForm, readJobScope } from "../utils/scope";

// Review de um projeto local (KAN-16 fase C, spec §5): escopo → criar job em
// draft → gate 1 (escopo) → gate 2 (execução) → /jobs/:id. Cada gate só
// avança com o clique do usuário; não há crédito nem saldo nesta tela.

const textareaStyle = {
  display: "block",
  width: "100%",
  minHeight: "6rem",
  fontFamily: "var(--font-mono, monospace)",
  marginTop: "var(--space-2)",
} as const;

function ScopeSummary({ job }: { job: JobDetail }) {
  const t = en.review;
  const scope = readJobScope(job.scope);
  return (
    <>
      <dt>{t.preset}</dt>
      <dd>{scope?.preset === "custom" ? t.presetCustom : t.wholeProject}</dd>
      {scope?.preset === "custom" && (
        <>
          <dt>{t.included}</dt>
          <dd>
            {scope.include.length > 0 ? (
              <code>{scope.include.join(", ")}</code>
            ) : (
              t.wholeProject
            )}
          </dd>
          <dt>{t.excluded}</dt>
          <dd>
            {scope.exclude.length > 0 ? (
              <code>{scope.exclude.join(", ")}</code>
            ) : (
              t.none
            )}
          </dd>
        </>
      )}
    </>
  );
}

export default function ScanSetupScreen() {
  const { Alert, ApprovalGate, Button, Card } = window.HiveUI;
  const t = en.review;
  const { name = "" } = useParams();
  const navigate = useNavigate();

  const [form, setForm] = useState<ScopeForm>({
    preset: "full",
    include: "",
    exclude: "",
  });
  const [scopeErrors, setScopeErrors] = useState<ScopeErrors>({});
  const [step, setStep] = useState<ReviewStep>({ kind: "configure" });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<ReviewError | null>(null);
  const [project, setProject] = useState<Project | null>(null);
  // Uma chave por envio de formulário; o reenvio igual reaproveita a chave.
  const keys = useRef(new SubmissionKey());

  // Tamanho e commit atual do projeto, para o resumo do gate 2. Falhar aqui
  // não bloqueia o Review: o servidor valida o projeto na criação.
  useEffect(() => {
    let alive = true;
    listProjects()
      .then((data) => {
        if (alive)
          setProject(data.projects.find((p) => p.name === name) ?? null);
      })
      .catch(() => {});
    return () => {
      alive = false;
    };
  }, [name]);

  useEffect(() => {
    if (step.kind === "done") navigate(jobPath(step.job.id));
  }, [step, navigate]);

  async function act(fn: () => Promise<void>) {
    if (busy) return;
    setBusy(true);
    setError(null);
    try {
      await fn();
    } catch (e) {
      setError(reviewErrorMessage(e));
    } finally {
      setBusy(false);
    }
  }

  const onCreate = () =>
    act(async () => {
      const outcome = await submitReview(name, form, keys.current);
      if (!outcome.ok) {
        setScopeErrors(outcome.errors);
        return;
      }
      setScopeErrors({});
      setStep(outcome.step);
    });

  const job = step.kind === "configure" ? null : step.job;
  const ceiling = job ? bandCeiling(job.band) : null;
  const commit =
    shortCommit(job?.commitSha ?? null) ?? shortCommit(project?.head ?? null);

  return (
    <div
      style={{
        display: "flex",
        flexDirection: "column",
        gap: "var(--space-5)",
        maxWidth: "960px",
      }}
    >
      <div>
        <Link to="/projects">{t.back}</Link>
        <h2 className="hv-text-h2" style={{ marginBottom: 0 }}>
          {t.title(name)}
        </h2>
        <p style={{ color: "var(--ink-muted)" }}>{t.intro}</p>
      </div>

      {error && (
        <Alert tone="danger" title={error.message}>
          {error.conflict && job ? (
            <Button
              variant="secondary"
              disabled={busy}
              onClick={() =>
                void act(async () => setStep(await reloadReview(job.id)))
              }
            >
              {t.reload}
            </Button>
          ) : (
            ""
          )}
        </Alert>
      )}

      {step.kind === "configure" && (
        <Card title={t.configureTitle}>
          <form
            onSubmit={(event) => {
              event.preventDefault();
              void onCreate();
            }}
          >
            <fieldset>
              <legend>{t.presetLegend}</legend>
              {(["full", "custom"] as const).map((preset) => (
                <label
                  key={preset}
                  style={{ display: "block", margin: "var(--space-2) 0" }}
                >
                  <input
                    type="radio"
                    name="preset"
                    value={preset}
                    checked={form.preset === preset}
                    onChange={() => setForm({ ...form, preset })}
                  />{" "}
                  {preset === "full" ? t.presetFull : t.presetCustom}
                </label>
              ))}
            </fieldset>

            {form.preset === "custom" && (
              <div
                style={{
                  display: "grid",
                  gridTemplateColumns: "repeat(auto-fit, minmax(240px, 1fr))",
                  gap: "var(--space-4)",
                  marginTop: "var(--space-4)",
                }}
              >
                {(["include", "exclude"] as const).map((field) => (
                  <label key={field}>
                    {field === "include" ? t.includeLabel : t.excludeLabel}
                    <textarea
                      value={form[field]}
                      onChange={(event) =>
                        setForm({ ...form, [field]: event.currentTarget.value })
                      }
                      aria-invalid={scopeErrors[field] ? true : undefined}
                      aria-describedby={`scope-${field}-hint`}
                      spellCheck={false}
                      style={textareaStyle}
                    />
                    <span
                      id={`scope-${field}-hint`}
                      style={{
                        display: "block",
                        color: scopeErrors[field]
                          ? "var(--danger, inherit)"
                          : "var(--ink-muted)",
                      }}
                    >
                      {scopeErrors[field] ?? t.pathsHint}
                    </span>
                  </label>
                ))}
              </div>
            )}

            {scopeErrors.form && (
              <p role="alert" style={{ color: "var(--danger, inherit)" }}>
                {scopeErrors.form}
              </p>
            )}

            <p>{t.nothingQueued}</p>
            <Button
              type="submit"
              variant="primary"
              disabled={busy}
              loading={busy}
            >
              {busy ? t.creating : t.create}
            </Button>
          </form>
        </Card>
      )}

      {step.kind === "scope" && (
        <ApprovalGate
          gate={t.gate1}
          title={t.gate1Title}
          approveLabel={busy ? t.working : t.confirmScope}
          rejectLabel={t.changeScope}
          onApprove={() =>
            void act(async () => setStep(await approveScope(step.job)))
          }
          onReject={() => {
            if (!busy) setStep({ kind: "configure" });
          }}
        >
          <dl>
            <dt>{t.project}</dt>
            <dd>{step.job.project}</dd>
            <ScopeSummary job={step.job} />
            <dt>{t.actions}</dt>
            <dd>{t.actionsValue}</dd>
          </dl>
          <p>{t.nothingQueued}</p>
        </ApprovalGate>
      )}

      {step.kind === "run" && (
        <ApprovalGate
          gate={t.gate2}
          title={t.gate2Title}
          approveLabel={busy ? t.working : t.startReview}
          rejectLabel={t.changeScope}
          onApprove={() =>
            void act(async () => setStep(await approveRun(step.job)))
          }
          onReject={() => {
            if (!busy) setStep({ kind: "configure" });
          }}
        >
          <dl>
            <dt>{t.project}</dt>
            <dd>{step.job.project}</dd>
            <dt>{t.commit}</dt>
            <dd>{commit ? <code>{commit}</code> : t.commitPending}</dd>
            <dt>{t.band}</dt>
            <dd>
              {step.job.band}
              {project ? ` (${formatBytes(project.sizeBytes)})` : ""}
            </dd>
            <dt>{t.ceiling}</dt>
            <dd>
              {ceiling
                ? t.ceilingValue(
                    ceiling.maxTokens.toLocaleString("en-US"),
                    String(ceiling.maxTurns),
                  )
                : t.ceilingUnknown}
            </dd>
            <ScopeSummary job={step.job} />
            <dt>{t.actions}</dt>
            <dd>{t.actionsValue}</dd>
          </dl>
        </ApprovalGate>
      )}

      {step.kind === "done" && (
        <Alert tone="success" title={t.queuedNotice}>
          <Link to={jobPath(step.job.id)}>{t.openJob}</Link>
        </Alert>
      )}
    </div>
  );
}
