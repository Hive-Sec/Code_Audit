import { useCallback, useEffect, useMemo, useState } from "react";
import { useParams } from "react-router";
import { ApiError } from "../api/client";
import { getJob } from "../api/jobs";
import type { JobDetail } from "../api/types";
import { en } from "../i18n/en";
import { formatDate } from "../utils/job-history";
import { jobStatusLabel, jobStatusTone, jobSteps } from "../utils/job-status";
import { shortCommit } from "../utils/projects";

type Load =
  | { kind: "loading" }
  | { kind: "error"; notFound: boolean }
  | { kind: "ready"; job: JobDetail };

/**
 * /jobs/:id mínimo (KAN-16 fase C): lê GET /api/v1/jobs/:id e mostra estado,
 * etapas, eventos gravados e o código de falha. Sem SSE, cancelar ou retomar
 * (fase D): o botão "Refresh" relê o job.
 */
export default function JobExecutionScreen() {
  // Leitura de window.HiveUI dentro do componente: o bundle.js carrega depois.
  const { Alert, Badge, Button, Card, JobSteps } = window.HiveUI;
  const t = en.jobExecution;
  const { id = "" } = useParams();
  const [load, setLoad] = useState<Load>({ kind: "loading" });
  const [refreshing, setRefreshing] = useState(false);

  const fetchJob = useCallback(async () => {
    setRefreshing(true);
    try {
      setLoad({ kind: "ready", job: await getJob(id) });
    } catch (e) {
      setLoad({
        kind: "error",
        notFound: e instanceof ApiError && e.status === 404,
      });
    } finally {
      setRefreshing(false);
    }
  }, [id]);

  useEffect(() => {
    setLoad({ kind: "loading" });
    void fetchJob();
  }, [fetchJob]);

  const job = load.kind === "ready" ? load.job : null;
  const steps = useMemo(() => (job ? jobSteps(job) : []), [job]);

  const refreshButton = (
    <Button
      variant="secondary"
      onClick={() => void fetchJob()}
      disabled={refreshing}
      loading={refreshing}
    >
      {en.common.refresh}
    </Button>
  );

  if (load.kind === "loading") {
    return <output>{en.common.loading}</output>;
  }

  if (load.kind === "error") {
    return (
      <Alert tone="danger" title={load.notFound ? t.notFound : t.loadFailed}>
        {load.notFound ? (
          ""
        ) : (
          <Button
            variant="secondary"
            onClick={() => void fetchJob()}
            disabled={refreshing}
          >
            {en.common.tryAgain}
          </Button>
        )}
      </Alert>
    );
  }

  const current = load.job;
  const commit = shortCommit(current.commitSha);
  const stopped = current.status === "canceled" || current.status === "expired";

  return (
    <div
      style={{
        display: "flex",
        flexDirection: "column",
        gap: "var(--space-6)",
      }}
    >
      <Card
        title={t.jobTitle(current.id)}
        actions={
          <div
            style={{
              display: "flex",
              gap: "var(--space-2)",
              alignItems: "center",
            }}
          >
            <Badge tone={jobStatusTone(current.status)}>
              {jobStatusLabel(current.status)}
            </Badge>
            {refreshButton}
          </div>
        }
      >
        <dl
          style={{
            display: "grid",
            gridTemplateColumns: "repeat(auto-fit, minmax(200px, 1fr))",
            gap: "var(--space-3)",
            marginTop: "var(--space-3)",
          }}
        >
          <div>
            <dt>{t.project}</dt>
            <dd>
              <strong>{current.project}</strong>
            </dd>
          </div>
          <div>
            <dt>{t.mode}</dt>
            <dd>{current.mode}</dd>
          </div>
          <div>
            <dt>{t.commit}</dt>
            <dd>{commit ? <code>{commit}</code> : t.commitPending}</dd>
          </div>
          <div>
            <dt>{t.band}</dt>
            <dd>{current.band}</dd>
          </div>
          <div>
            <dt>{t.created}</dt>
            <dd>{formatDate(current.createdAt)}</dd>
          </div>
          <div>
            <dt>{t.finished}</dt>
            <dd>{formatDate(current.finishedAt)}</dd>
          </div>
          <div>
            <dt>{t.attempt}</dt>
            <dd>
              {current.attempt} / {current.maxAttempts}
            </dd>
          </div>
          <div>
            <dt>{t.findings}</dt>
            <dd>{current.findingsCount}</dd>
          </div>
        </dl>
        <p style={{ color: "var(--ink-muted)", fontSize: "0.875rem" }}>
          {t.refreshHint}
        </p>
      </Card>

      {current.status === "failed" && (
        <Alert tone="danger" title={t.failedTitle}>
          {current.failureCode ? t.failureCode(current.failureCode) : ""}
        </Alert>
      )}

      {stopped && (
        <Alert
          tone="warning"
          title={t.stoppedTitle(jobStatusLabel(current.status))}
        >
          {current.failureCode ? t.failureCode(current.failureCode) : ""}
        </Alert>
      )}

      <Card title={t.stagesTitle}>
        <div style={{ padding: "var(--space-2) 0" }}>
          <JobSteps label={t.stagesLabel} steps={steps} />
        </div>
      </Card>

      <Card title={t.eventsTitle}>
        {current.stages.length === 0 ? (
          <p>{t.noEvents}</p>
        ) : (
          <ol aria-label={t.eventsLabel} style={{ margin: 0 }}>
            {current.stages.map((stage) => (
              <li key={stage.seq}>
                <code>{stage.code}</code>{" "}
                <span style={{ color: "var(--ink-muted)" }}>
                  {stage.type} · {formatDate(stage.at)}
                </span>
              </li>
            ))}
          </ol>
        )}
      </Card>
    </div>
  );
}
