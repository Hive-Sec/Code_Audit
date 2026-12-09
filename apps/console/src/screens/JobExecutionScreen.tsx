import { useMemo } from "react";
import { en } from "../i18n/en";
import { sampleRunningJob } from "../mock/job-sample";
import type {
  ActivityItem,
  ActivityStep,
  JobExecutionData,
  JobStep,
  RunLogLine,
} from "../types/job-execution";
import { sanitizeText } from "../utils/masking";

export interface JobExecutionScreenProps {
  data?: JobExecutionData;
}

/**
 * KAN-66: Tela do operador para acompanhamento em tempo real das etapas do job,
 * ações agrupadas por etapa e log do runner.
 *
 * Consome os componentes do Design System HIVE (JobSteps, ActivityTimeline, RunLog).
 * Garante a regra RS-01: segredos nunca chegam em texto plano à tela.
 */
export default function JobExecutionScreen({
  data = sampleRunningJob,
}: JobExecutionScreenProps) {
  // Leitura de window.HiveUI obrigatoriamente dentro do componente,
  // pois bundle.js é carregado dinamicamente via script clássico.
  const { Card, Badge, JobSteps, ActivityTimeline, RunLog } = window.HiveUI;
  const t = en.jobExecution;

  // Sanitização estrita contra vazamento de segredos (RS-01)
  const sanitizedStages = useMemo(() => {
    return data.stages.map((stage) => ({
      ...stage,
      items: (stage.items || []).map(
        (it): ActivityItem => ({
          ...it,
          title: sanitizeText(it.title),
          detail: it.detail ? sanitizeText(it.detail) : undefined,
        }),
      ),
    }));
  }, [data.stages]);

  const sanitizedLogs = useMemo(() => {
    return data.logs.map(
      (line): RunLogLine => ({
        ...line,
        text: sanitizeText(line.text),
      }),
    );
  }, [data.logs]);

  // Passos para o JobSteps (5 etapas canônicas: Scope, Scan, Analysis, Fix, Report)
  const jobStepsData: JobStep[] = useMemo(() => {
    return sanitizedStages.map((s) => ({
      label: s.label,
      status: s.status,
    }));
  }, [sanitizedStages]);

  // Etapas para o ActivityTimeline (com suas respectivas ações por etapa)
  const timelineStepsData: ActivityStep[] = useMemo(() => {
    return sanitizedStages.map((s) => ({
      label: s.label,
      status: s.status,
      items: s.items,
    }));
  }, [sanitizedStages]);

  return (
    <div
      style={{
        display: "flex",
        flexDirection: "column",
        gap: "var(--space-6)",
      }}
    >
      {/* Cabeçalho do Job */}
      <Card
        title={t.jobTitle(data.job.id)}
        actions={
          <div style={{ display: "flex", gap: "var(--space-2)" }}>
            {data.job.isLive && <Badge tone="low">{t.live}</Badge>}
            <Badge tone="neutral">
              {t.mode} {data.job.mode}
            </Badge>
          </div>
        }
      >
        <div
          style={{
            display: "grid",
            gridTemplateColumns: "repeat(auto-fit, minmax(200px, 1fr))",
            gap: "var(--space-4)",
            marginTop: "var(--space-3)",
            fontSize: "0.875rem",
          }}
        >
          <div>
            <span style={{ color: "var(--ink-muted)" }}>{t.repository}</span>{" "}
            <strong>{data.job.repository}</strong>
          </div>
          <div>
            <span style={{ color: "var(--ink-muted)" }}>{t.branch}</span>{" "}
            <code>{data.job.branch}</code>
          </div>
          <div>
            <span style={{ color: "var(--ink-muted)" }}>{t.commit}</span>{" "}
            <code>{data.job.commitSha}</code>
          </div>
          {data.job.startedAt && (
            <div>
              <span style={{ color: "var(--ink-muted)" }}>{t.started}</span>{" "}
              <span>{data.job.startedAt}</span>
            </div>
          )}
        </div>
      </Card>

      {/* 1. Etapas do Job (JobSteps) */}
      <Card title={t.stagesTitle}>
        <div style={{ padding: "var(--space-2) 0" }}>
          <JobSteps label={t.stagesLabel} steps={jobStepsData} />
        </div>
      </Card>

      {/* 2. Linha do Tempo de Atividades por Etapa (ActivityTimeline) */}
      <Card title={t.actionsTitle}>
        <p
          style={{
            color: "var(--ink-muted)",
            fontSize: "0.875rem",
            marginBottom: "var(--space-4)",
          }}
        >
          {t.actionsHint}
        </p>
        <ActivityTimeline label={t.timelineLabel} steps={timelineStepsData} />
      </Card>

      {/* 3. Log do Runner (RunLog) */}
      <Card title={t.runnerTitle}>
        <RunLog
          title={t.runLogTitle}
          live={data.job.isLive}
          lines={sanitizedLogs}
        />
      </Card>
    </div>
  );
}
