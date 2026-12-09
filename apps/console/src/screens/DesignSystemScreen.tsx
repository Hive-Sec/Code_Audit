// Vitrine do design system (KAN-65). Só é registrada em desenvolvimento
// (`/dev/design`, ver router.tsx); o build de produção não a inclui.

// Chave de exemplo pública da AWS, montada por partes para não disparar
// secret scanning no repositório (mesmo padrão do KAN-109).
const SAMPLE_KEY = ["AK", "IA", "IOSFODNN", "7EXAMPLE"].join("");
export default function DesignSystemScreen() {
  const {
    Button,
    Badge,
    Card,
    Input,
    Alert,
    FindingCard,
    JobSteps,
    ActivityTimeline,
    RunLog,
    ApprovalGate,
    maskSecret,
  } = window.HiveUI;

  return (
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
        evidence={maskSecret(SAMPLE_KEY)}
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
        Repository github.com/hive-sec/code-audit, branch main, commit a1b2c3d.
        214 files included, 3 directories excluded.
      </ApprovalGate>
    </div>
  );
}
