import {
  decideReservation,
  sampleCreditBalance,
  sampleCreditUsage,
  sampleRequestedReserve,
} from "../utils/credits-dashboard";

export default function CreditsScreen() {
  const { Alert, Badge, Card } = window.HiveUI;
  const decision = decideReservation(
    sampleCreditBalance,
    sampleRequestedReserve,
  );

  return (
    <div
      style={{
        display: "flex",
        flexDirection: "column",
        gap: "var(--space-5)",
      }}
    >
      <Alert tone="info" title="Sample credit account">
        This dashboard uses demonstration data; the customer credit API is not
        connected to the console yet.
      </Alert>

      <Card title="Available balance">
        <p
          style={{
            fontSize: "2rem",
            fontWeight: 700,
            margin: "var(--space-2) 0",
          }}
        >
          {sampleCreditBalance.toString()} credits
        </p>
        <p>
          Required reserve for the sample job:{" "}
          {sampleRequestedReserve.toString()} credits.
        </p>
        {!decision.allowed && (
          <Alert tone="warning" title="Job cannot be queued">
            {decision.message}
          </Alert>
        )}
      </Card>

      <Card title="Usage by job">
        <div style={{ overflowX: "auto" }}>
          <table>
            <caption>
              Tokens, runtime, analyzed code, findings, pull requests and
              charged credits
            </caption>
            <thead>
              <tr>
                <th scope="col">Repository / job</th>
                <th scope="col">Tokens</th>
                <th scope="col">Time</th>
                <th scope="col">Code analyzed</th>
                <th scope="col">Findings</th>
                <th scope="col">Pull requests</th>
                <th scope="col">Credits</th>
              </tr>
            </thead>
            <tbody>
              {sampleCreditUsage.map((job) => (
                <tr key={job.id}>
                  <td>
                    {job.repository}
                    <br />
                    <code>{job.id}</code>
                  </td>
                  <td>
                    {job.inputTokens.toLocaleString("en-US")} in /{" "}
                    {job.outputTokens.toLocaleString("en-US")} out
                  </td>
                  <td>{Math.round(job.durationMs / 1_000)} s</td>
                  <td>
                    {job.filesRead} files /{" "}
                    {job.linesRead.toLocaleString("en-US")} lines
                  </td>
                  <td>{job.findings}</td>
                  <td>{job.pullRequests}</td>
                  <td>
                    <Badge tone="neutral">{job.chargedCredits}</Badge>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </Card>
    </div>
  );
}
