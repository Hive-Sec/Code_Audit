import { useState } from "react";
import CreditsScreen from "./screens/CreditsScreen";
import FindingsScreen from "./screens/FindingsScreen";
import JobExecutionScreen from "./screens/JobExecutionScreen";
import JobHistoryScreen from "./screens/JobHistoryScreen";
import ReportScreen from "./screens/ReportScreen";
import RepositoriesScreen from "./screens/RepositoriesScreen";
import ScanSetupScreen from "./screens/ScanSetupScreen";

// Tela de fundação do design system (KAN-65) e tela do operador (KAN-66).
// A leitura de window.HiveUI tem que ficar DENTRO do componente: main.tsx
// importa este módulo estaticamente, e um import é avaliado antes de
// bootstrap() rodar — ler window.HiveUI no topo do módulo quebraria porque
// o bundle.js ainda não carregou nesse momento.

export default function App() {
  const {
    Button,
    Badge,
    Card,
    Input,
    Alert,
    CodeBlock,
    FindingCard,
    JobSteps,
    ActivityTimeline,
    RunLog,
    ApprovalGate,
    maskSecret,
  } = window.HiveUI;
  const [theme, setTheme] = useState<"dark" | "light">("dark");
  const [view, setView] = useState<
    | "job"
    | "findings"
    | "setup"
    | "repositories"
    | "report"
    | "history"
    | "credits"
    | "design"
  >("job");

  function toggleTheme() {
    const next = theme === "dark" ? "light" : "dark";
    document.documentElement.dataset.theme = next;
    setTheme(next);
  }

  return (
    <div
      style={{
        background: "var(--bg)",
        color: "var(--ink)",
        minHeight: "100vh",
        padding: "var(--space-6)",
      }}
    >
      <header
        style={{
          display: "flex",
          alignItems: "center",
          justifyContent: "space-between",
          marginBottom: "var(--space-6)",
          flexWrap: "wrap",
          gap: "var(--space-3)",
        }}
      >
        <div
          style={{
            display: "flex",
            alignItems: "center",
            gap: "var(--space-4)",
          }}
        >
          <h1 className="hv-text-h1">HIVE Console</h1>
          <div style={{ display: "flex", gap: "var(--space-2)" }}>
            <Button
              variant={view === "job" ? "primary" : "secondary"}
              onClick={() => setView("job")}
            >
              Execução do Job (KAN-66)
            </Button>
            <Button
              variant={view === "findings" ? "primary" : "secondary"}
              onClick={() => setView("findings")}
            >
              Findings (KAN-69)
            </Button>
            <Button
              variant={view === "setup" ? "primary" : "secondary"}
              onClick={() => setView("setup")}
            >
              Review setup (KAN-67)
            </Button>
            <Button
              variant={view === "repositories" ? "primary" : "secondary"}
              onClick={() => setView("repositories")}
            >
              Repositories (KAN-70)
            </Button>
            <Button
              variant={view === "report" ? "primary" : "secondary"}
              onClick={() => setView("report")}
            >
              Report (KAN-74)
            </Button>
            <Button
              variant={view === "history" ? "primary" : "secondary"}
              onClick={() => setView("history")}
            >
              Job history (KAN-81)
            </Button>
            <Button
              variant={view === "credits" ? "primary" : "secondary"}
              onClick={() => setView("credits")}
            >
              Credits (KAN-82)
            </Button>
            <Button
              variant={view === "design" ? "primary" : "secondary"}
              onClick={() => setView("design")}
            >
              Design System (KAN-65)
            </Button>
          </div>
        </div>
        <Button variant="secondary" onClick={toggleTheme}>
          {theme === "dark" ? "Switch to light theme" : "Switch to dark theme"}
        </Button>
      </header>

      {view === "job" ? (
        <JobExecutionScreen />
      ) : view === "findings" ? (
        <FindingsScreen />
      ) : view === "setup" ? (
        <ScanSetupScreen />
      ) : view === "repositories" ? (
        <RepositoriesScreen />
      ) : view === "report" ? (
        <ReportScreen />
      ) : view === "history" ? (
        <JobHistoryScreen />
      ) : view === "credits" ? (
        <CreditsScreen />
      ) : (
        <div
          style={{
            display: "flex",
            flexDirection: "column",
            gap: "var(--space-5)",
          }}
        >
          <Card title="Buttons and badges">
            <div
              style={{
                display: "flex",
                gap: "var(--space-3)",
                flexWrap: "wrap",
                alignItems: "center",
              }}
            >
              <Button variant="primary">Review</Button>
              <Button variant="secondary">Fix</Button>
              <Button variant="ghost">Cancel</Button>
              <Button variant="danger">Disconnect</Button>
              <Badge tone="critical">Critical</Badge>
              <Badge tone="high">High</Badge>
              <Badge tone="medium">Medium</Badge>
              <Badge tone="low">Low</Badge>
              <Badge tone="success">Fixed</Badge>
            </div>
          </Card>

          <Card title="Input">
            <Input
              label="Repository"
              placeholder="github.com/hive-sec/code-audit"
              mono
            />
          </Card>

          <Alert tone="info" title="Nothing is merged automatically">
            The review is yours. HIVE never commits without an approved gate.
          </Alert>

          <JobSteps
            label="Scan steps"
            steps={[
              { label: "Scope", status: "done" },
              { label: "Scan", status: "active" },
              { label: "Analysis", status: "pending" },
              { label: "Fix", status: "pending" },
              { label: "Report", status: "pending" },
            ]}
          />

          <ActivityTimeline
            label="Job activity"
            steps={[
              {
                label: "Scope",
                status: "done",
                items: [
                  {
                    kind: "scan",
                    title: "Repository cloned",
                    time: "14:02:00",
                  },
                ],
              },
              {
                label: "Scan",
                status: "active",
                items: [
                  {
                    kind: "scan",
                    title: "gitleaks detect",
                    detail: "gitleaks detect --no-git",
                    time: "14:02:11",
                  },
                  {
                    kind: "read",
                    title: "Reading src/config/storage.ts",
                    time: "14:02:14",
                  },
                ],
              },
              { label: "Analysis", status: "pending" },
            ]}
          />

          <RunLog
            title="Run log"
            live
            lines={[
              {
                time: "14:02:00",
                level: "info",
                text: "Clone complete, no submodules.",
              },
              {
                time: "14:02:14",
                level: "warn",
                text: "Large file skipped: dist/bundle.map",
              },
            ]}
          />

          <FindingCard
            severity="critical"
            id="HV-0042"
            source="gitleaks"
            confidence="high"
            title="Access key embedded in code"
            file="src/config/storage.ts"
            line={42}
            evidence={maskSecret("AKIAIOSFODNN7EXAMPLE")}
            masked
            impact="Full access to the storage bucket from the key alone."
            fix="Move the key to the secret manager and read it from the environment."
            actions={
              <>
                <Button variant="secondary">Dismiss</Button>
                <Button variant="primary">Fix</Button>
              </>
            }
          />

          <ApprovalGate
            gate="Gate 1 · Scope"
            title="Confirm the scan scope"
            approveLabel="Approve"
            rejectLabel="Revise scope"
          >
            Repository github.com/hive-sec/code-audit, branch main, commit
            a1b2c3d. 214 files included, 3 directories excluded.
          </ApprovalGate>
        </div>
      )}
    </div>
  );
}
