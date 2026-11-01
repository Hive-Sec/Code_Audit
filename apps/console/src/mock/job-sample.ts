import type { JobExecutionData } from "../types/job-execution";

export const sampleRunningJob: JobExecutionData = {
  job: {
    id: "job-8f2a1b9c-4e7d-41a2",
    repository: "hive-sec/code-audit",
    branch: "main",
    commitSha: "22b8926",
    mode: "scan",
    startedAt: "2026-10-23T20:58:32Z",
    isLive: true,
  },
  stages: [
    {
      label: "Escopo",
      status: "done",
      items: [
        {
          kind: "scan",
          title: "Clonagem rasa do repositório",
          detail:
            "git clone --depth 1 https://github.com/hive-sec/code-audit (commit 22b8926)",
          time: "20:58:33",
        },
        {
          kind: "read",
          title: "Verificação de admissão e escopo",
          detail: "214 arquivos avaliados; submodulos e hooks bloqueados",
          time: "20:58:35",
        },
      ],
    },
    {
      label: "Varredura",
      status: "done",
      items: [
        {
          kind: "scan",
          title: "Gitleaks 8.30.1 (regras padrão)",
          detail: "Varredura determinística de segredos concluída",
          time: "20:58:38",
        },
        {
          kind: "scan",
          title: "Trivy e OSV-Scanner (bases offline)",
          detail:
            "Análise de dependências em bun.lock e vulnerabilidades conhecidas",
          time: "20:58:45",
        },
      ],
    },
    {
      label: "Análise",
      status: "active",
      items: [
        {
          kind: "analysis",
          title: "Inicialização do motor Pi no sandbox",
          detail: "Sandbox isolado sem rede externa e sem shell (bash)",
          time: "20:58:50",
        },
        {
          kind: "read",
          title: "Inspeção do fluxo de credenciais",
          detail:
            "Leitura de src/scanners/gitleaks.ts e verificação de sanitização",
          time: "20:59:02",
        },
        {
          kind: "analysis",
          title: "Triagem contextual com LLM via proxy",
          detail: "Conectado ao proxy de inferência 127.0.0.1:8080 (DeepSeek)",
          time: "20:59:15",
        },
      ],
    },
    {
      label: "Correção",
      status: "pending",
      items: [],
    },
    {
      label: "Relatório",
      status: "pending",
      items: [],
    },
  ],
  logs: [
    {
      time: "20:58:32",
      level: "info",
      text: "Job claimed by worker on VPS B. Initializing sandbox container.",
    },
    {
      time: "20:58:34",
      level: "info",
      text: "FETCH stage: shallow clone completed for commit 22b8926.",
    },
    {
      time: "20:58:38",
      level: "info",
      text: "SCAN stage: gitleaks completed (exit 0). Found 1 candidate finding.",
    },
    {
      time: "20:58:40",
      level: "warn",
      text: "Scanner notice: found raw token in scratch file: AKIAIOSFODNN7EXAMPLE - masking applied automatically.",
    },
    {
      time: "20:58:45",
      level: "info",
      text: "SCAN stage: osv-scanner and trivy completed against local databases.",
    },
    {
      time: "20:58:50",
      level: "info",
      text: "ANALYZE stage: Pi runner launched with tools: read, grep, find, ls, scan_run, scan_results.",
    },
    {
      time: "20:59:15",
      level: "info",
      text: "Pi agent querying inference proxy for AST context.",
    },
  ],
};

export const sampleCompletedJob: JobExecutionData = {
  ...sampleRunningJob,
  job: {
    ...sampleRunningJob.job,
    id: "job-4a7c2e10-9d12-4c11",
    repository: "hive-sec/code-audit",
    branch: "main",
    commitSha: "31c3ca2",
    mode: "scan",
    startedAt: "2026-10-31T14:18:00Z",
    isLive: false,
  },
  stages: sampleRunningJob.stages.map((stage) => ({
    ...stage,
    status: "done",
  })),
};
