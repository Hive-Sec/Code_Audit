// Fixture de teste (antes src/mock/job-sample.ts): a tela /jobs/:id lê a API
// desde a fase C; estes dados só exercitam os componentes do design system.
import type { JobExecutionData } from "../../src/types/job-execution";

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
      label: "Scope",
      status: "done",
      items: [
        {
          kind: "scan",
          title: "Shallow clone of the repository",
          detail:
            "git clone --depth 1 https://github.com/hive-sec/code-audit (commit 22b8926)",
          time: "20:58:33",
        },
        {
          kind: "read",
          title: "Admission and scope check",
          detail: "214 files evaluated; submodules and hooks blocked",
          time: "20:58:35",
        },
      ],
    },
    {
      label: "Scan",
      status: "done",
      items: [
        {
          kind: "scan",
          title: "Gitleaks 8.30.1 (default rules)",
          detail: "Deterministic secret scan completed",
          time: "20:58:38",
        },
        {
          kind: "scan",
          title: "Trivy and OSV-Scanner (offline databases)",
          detail:
            "Dependency analysis of bun.lock against known vulnerabilities",
          time: "20:58:45",
        },
      ],
    },
    {
      label: "Analysis",
      status: "active",
      items: [
        {
          kind: "analysis",
          title: "Pi engine started in the sandbox",
          detail: "Isolated sandbox without external network or shell (bash)",
          time: "20:58:50",
        },
        {
          kind: "read",
          title: "Credential flow inspection",
          detail:
            "Reading src/scanners/gitleaks.ts and checking output sanitization",
          time: "20:59:02",
        },
        {
          kind: "analysis",
          title: "Contextual triage with the LLM through the proxy",
          detail: "Connected to the inference proxy 127.0.0.1:8080 (DeepSeek)",
          time: "20:59:15",
        },
      ],
    },
    {
      label: "Fix",
      status: "pending",
      items: [],
    },
    {
      label: "Report",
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
