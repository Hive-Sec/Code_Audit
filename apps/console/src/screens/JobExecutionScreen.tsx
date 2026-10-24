import { useMemo } from "react";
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
  const { Card, Badge, JobSteps, ActivityTimeline, RunLog, Alert } =
    window.HiveUI;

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

  // Passos para o JobSteps (5 etapas canônicas: Escopo, Varredura, Análise, Correção, Relatório)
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
        title={`Job ${data.job.id}`}
        actions={
          <div style={{ display: "flex", gap: "var(--space-2)" }}>
            {data.job.isLive && <Badge tone="low">Transmissão ao vivo</Badge>}
            <Badge tone="neutral">Modo: {data.job.mode}</Badge>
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
            <span style={{ color: "var(--ink-muted)" }}>Repositório:</span>{" "}
            <strong>{data.job.repository}</strong>
          </div>
          <div>
            <span style={{ color: "var(--ink-muted)" }}>Branch:</span>{" "}
            <code>{data.job.branch}</code>
          </div>
          <div>
            <span style={{ color: "var(--ink-muted)" }}>Commit:</span>{" "}
            <code>{data.job.commitSha}</code>
          </div>
          {data.job.startedAt && (
            <div>
              <span style={{ color: "var(--ink-muted)" }}>Início:</span>{" "}
              <span>{data.job.startedAt}</span>
            </div>
          )}
        </div>
      </Card>

      {/* 1. Etapas do Job (JobSteps) */}
      <Card title="Etapas do Job">
        <div style={{ padding: "var(--space-2) 0" }}>
          <JobSteps
            label="Etapas de auditoria"
            steps={jobStepsData}
          />
        </div>
      </Card>

      {/* 2. Linha do Tempo de Atividades por Etapa (ActivityTimeline) */}
      <Card title="Ações da Execução">
        <p
          style={{
            color: "var(--ink-muted)",
            fontSize: "0.875rem",
            marginBottom: "var(--space-4)",
          }}
        >
          A etapa ativa e a etapa em gate abrem por padrão; as etapas concluídas
          permanecem recolhidas.
        </p>
        <ActivityTimeline
          label="Linha do tempo de atividades"
          steps={timelineStepsData}
        />
      </Card>

      {/* 3. Log do Runner (RunLog) */}
      <Card title="Terminal do Runner">
        <RunLog
          title="Console de Execução (VPS B)"
          live={data.job.isLive}
          lines={sanitizedLogs}
        />
      </Card>
    </div>
  );
}
