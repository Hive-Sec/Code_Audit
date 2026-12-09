import { Link } from "react-router";
import { en } from "../i18n/en";
import { sampleCompletedJob } from "../mock/job-sample";
import {
  type HistoricalJobStatus,
  canOpenHistoricalJob,
} from "../utils/job-history";

const HISTORY = [
  {
    id: sampleCompletedJob.job.id,
    repository: sampleCompletedJob.job.repository,
    date: "2026-10-31 14:18 UTC",
    status: "completed",
    credits: 42,
  },
  {
    id: "job-9d82e103-41f4-4860",
    repository: "hive-sec/sample-service",
    date: "2026-10-30 10:04 UTC",
    status: "failed",
    credits: 0,
  },
  {
    id: "job-21bc65a8-87ea-4bd0",
    repository: "acme/private-api",
    date: "2026-10-28 09:12 UTC",
    status: "canceled",
    credits: 0,
  },
] as const;

export default function JobHistoryScreen() {
  const { Alert, Badge, Card } = window.HiveUI;

  return (
    <div
      style={{
        display: "flex",
        flexDirection: "column",
        gap: "var(--space-5)",
      }}
    >
      <Alert tone="info" title="Sample job history">
        History entries are demonstration data. Reopened jobs are read-only;
        this console does not load the job-history API yet.
      </Alert>

      <Card title="Recent jobs">
        <div style={{ overflowX: "auto" }}>
          <table>
            <caption>
              Job history with repository, date, status and credits
            </caption>
            <thead>
              <tr>
                <th scope="col">Repository</th>
                <th scope="col">Date</th>
                <th scope="col">Status</th>
                <th scope="col">Credits</th>
                <th scope="col">Details</th>
              </tr>
            </thead>
            <tbody>
              {HISTORY.map((job) => (
                <tr key={job.id}>
                  <td>{job.repository}</td>
                  <td>{job.date}</td>
                  <td>
                    <Badge
                      tone={job.status === "completed" ? "success" : "neutral"}
                    >
                      {job.status}
                    </Badge>
                  </td>
                  <td>{job.credits}</td>
                  <td>
                    {canOpenHistoricalJob(job.status as HistoricalJobStatus) ? (
                      <Link to={`/jobs/${encodeURIComponent(job.id)}`}>
                        {en.jobHistory.open}
                      </Link>
                    ) : (
                      <span>Not available</span>
                    )}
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
