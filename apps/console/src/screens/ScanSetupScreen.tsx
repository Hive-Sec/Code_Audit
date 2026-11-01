import { useState } from "react";
import {
  ESTIMATED_GATE_RESERVATION,
  SAMPLE_INSUFFICIENT_BALANCE,
  SAMPLE_SUFFICIENT_BALANCE,
  evaluateGateReservation,
} from "../utils/gate-cost";
import { type GateState, advanceGate } from "../utils/scan-gates";

const REPOSITORIES = [
  {
    id: "hive-sec/code-audit",
    label: "hive-sec/code-audit",
    band: "small",
    branches: [
      { name: "main", commit: "31c3ca2" },
      { name: "release/1.x", commit: "1a2b3c4" },
    ],
  },
  {
    id: "hive-sec/sample-service",
    label: "hive-sec/sample-service",
    band: "small",
    branches: [{ name: "main", commit: "7d8e9f0" }],
  },
] as const;

const PATH_OPTIONS = ["src/", "apps/", "tests/"] as const;
const EXCLUDED_PATHS = [".git/", "node_modules/", "dist/", "vendor/"];

export default function ScanSetupScreen() {
  const { Alert, ApprovalGate, Button, Card, Input } = window.HiveUI;
  const [gate, setGate] = useState<GateState>("configure");
  const [repositoryId, setRepositoryId] = useState<string>(REPOSITORIES[0].id);
  const [branch, setBranch] = useState<string>(
    REPOSITORIES[0].branches[0].name,
  );
  const [includedPaths, setIncludedPaths] = useState<string[]>(["src/"]);
  const [availableCredits, setAvailableCredits] = useState(
    SAMPLE_SUFFICIENT_BALANCE,
  );
  const reservation = evaluateGateReservation(availableCredits);

  const repository =
    REPOSITORIES.find((item) => item.id === repositoryId) ?? REPOSITORIES[0];
  const selectedBranch =
    repository.branches.find((item) => item.name === branch) ??
    repository.branches[0];

  function changeRepository(value: string) {
    const next = REPOSITORIES.find((item) => item.id === value);
    if (!next) return;
    setRepositoryId(next.id);
    setBranch(next.branches[0].name);
  }

  function togglePath(path: string) {
    setIncludedPaths((current) =>
      current.includes(path)
        ? current.filter((item) => item !== path)
        : [...current, path],
    );
  }

  function transition(action: "review" | "approve" | "reject") {
    setGate((current) => advanceGate(current, action));
  }

  return (
    <div
      style={{
        display: "flex",
        flexDirection: "column",
        gap: "var(--space-5)",
        maxWidth: "960px",
      }}
    >
      <Alert tone="warning" title="Interactive prototype">
        This screen uses sample repositories and does not create or enqueue a
        real job; the job API is not connected yet.
      </Alert>

      {gate === "configure" && (
        <Card title="Configure a read-only review">
          <div
            style={{
              display: "grid",
              gridTemplateColumns: "repeat(auto-fit, minmax(240px, 1fr))",
              gap: "var(--space-4)",
            }}
          >
            <label>
              Repository
              <select
                aria-label="Repository"
                value={repository.id}
                onChange={(event) =>
                  changeRepository(event.currentTarget.value)
                }
              >
                {REPOSITORIES.map((item) => (
                  <option key={item.id} value={item.id}>
                    {item.label}
                  </option>
                ))}
              </select>
            </label>
            <label>
              Branch
              <select
                aria-label="Branch"
                value={selectedBranch.name}
                onChange={(event) => setBranch(event.currentTarget.value)}
              >
                {repository.branches.map((item) => (
                  <option key={item.name} value={item.name}>
                    {item.name}
                  </option>
                ))}
              </select>
            </label>
          </div>

          <fieldset style={{ marginTop: "var(--space-4)" }}>
            <legend>Included paths</legend>
            {PATH_OPTIONS.map((path) => (
              <label
                key={path}
                style={{ display: "block", margin: "var(--space-2) 0" }}
              >
                <input
                  type="checkbox"
                  checked={includedPaths.includes(path)}
                  onChange={() => togglePath(path)}
                />{" "}
                {path}
              </label>
            ))}
          </fieldset>
          <p>Excluded by policy: {EXCLUDED_PATHS.join(", ")}</p>
          <Input
            label="Resolved commit"
            value={selectedBranch.commit}
            readOnly
            mono
          />
          <p>Mode: Review (read-only). No free-text scope is accepted.</p>
          <Button
            variant="primary"
            disabled={includedPaths.length === 0}
            onClick={() => transition("review")}
          >
            Review exact scope
          </Button>
        </Card>
      )}

      {gate === "scope" && (
        <ApprovalGate
          gate="Gate 1 · Scope"
          title="Confirm exactly what will be read"
          approveLabel="Approve scope"
          rejectLabel="Change selection"
          onApprove={() => transition("approve")}
          onReject={() => transition("reject")}
        >
          <dl>
            <dt>Repository</dt>
            <dd>{repository.label}</dd>
            <dt>Branch and commit</dt>
            <dd>
              {selectedBranch.name} · {selectedBranch.commit}
            </dd>
            <dt>Included paths</dt>
            <dd>{includedPaths.join(", ")}</dd>
            <dt>Excluded paths</dt>
            <dd>{EXCLUDED_PATHS.join(", ")}</dd>
            <dt>Actions</dt>
            <dd>
              Read the selected commit and run the applicable offline scanners.
            </dd>
          </dl>
          <p>
            Estimated maximum: {ESTIMATED_GATE_RESERVATION.toString()} credits
            (the small-band cap). The actual charge is based on measured use.
          </p>
          <p>Nothing is queued until Gate 2 is explicitly approved.</p>
        </ApprovalGate>
      )}

      {gate === "run" && !reservation.allowed && (
        <Card title="Execution approval blocked">
          <Alert tone="warning" title="Insufficient credits">
            {reservation.message}
          </Alert>
          <p>
            Available balance: {availableCredits.toString()} credits. Required
            reserve: {ESTIMATED_GATE_RESERVATION.toString()} credits.
          </p>
          <Button
            variant="secondary"
            onClick={() => setAvailableCredits(SAMPLE_SUFFICIENT_BALANCE)}
          >
            Restore sufficient demo balance
          </Button>
          <Button variant="ghost" onClick={() => transition("reject")}>
            Change scope
          </Button>
        </Card>
      )}

      {gate === "run" && reservation.allowed && (
        <ApprovalGate
          gate="Gate 2 · Execution"
          title="Approve the read-only job and credit reservation"
          approveLabel="Approve and queue job"
          rejectLabel="Reject"
          onApprove={() => transition("approve")}
          onReject={() => transition("reject")}
        >
          <dl>
            <dt>Repository</dt>
            <dd>{repository.label}</dd>
            <dt>Commit</dt>
            <dd>{selectedBranch.commit}</dd>
            <dt>Mode and actions</dt>
            <dd>
              Read-only review: clone, scan and analyze; no file changes or pull
              request.
            </dd>
            <dt>Reserved credits</dt>
            <dd>
              {ESTIMATED_GATE_RESERVATION.toString()} credits (sample{" "}
              {repository.band}-band cap)
            </dd>
            <dt>Estimated maximum and job cost ceiling</dt>
            <dd>{ESTIMATED_GATE_RESERVATION.toString()} credits</dd>
            <dt>Available balance</dt>
            <dd>{availableCredits.toString()} credits</dd>
          </dl>
          <p>
            Approval is a deliberate button click; this gate never advances on a
            timer.
          </p>
          <Button
            variant="ghost"
            onClick={() => setAvailableCredits(SAMPLE_INSUFFICIENT_BALANCE)}
          >
            Show insufficient-balance example
          </Button>
        </ApprovalGate>
      )}

      {gate === "demo-complete" && (
        <Alert tone="success" title="Gate 2 approved in this prototype">
          No job was created or queued because the backend endpoint is not
          connected.
        </Alert>
      )}
    </div>
  );
}
