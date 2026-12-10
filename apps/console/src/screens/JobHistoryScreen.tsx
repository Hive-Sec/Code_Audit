import { useCallback, useEffect, useState } from "react";
import { Link } from "react-router";
import { listJobs } from "../api/jobs";
import { en } from "../i18n/en";
import {
  EMPTY_HISTORY,
  type HistoryState,
  appendPage,
  formatDate,
} from "../utils/job-history";
import { jobStatusLabel, jobStatusTone } from "../utils/job-status";
import { jobPath } from "../utils/review-flow";

// Histórico de jobs (KAN-16 fase C): GET /api/v1/jobs paginado por cursor,
// mais recentes primeiro. "Load more" pede a página seguinte.
export default function JobHistoryScreen() {
  const { Alert, Badge, Button, Card } = window.HiveUI;
  const t = en.jobHistory;
  const [history, setHistory] = useState<HistoryState>(EMPTY_HISTORY);
  const [loading, setLoading] = useState(true);
  const [loaded, setLoaded] = useState(false);
  const [failed, setFailed] = useState(false);

  const load = useCallback(
    async (cursor: string | null, base: HistoryState) => {
      setLoading(true);
      setFailed(false);
      try {
        setHistory(appendPage(base, await listJobs(cursor)));
        setLoaded(true);
      } catch {
        setFailed(true);
      } finally {
        setLoading(false);
      }
    },
    [],
  );

  useEffect(() => {
    void load(null, EMPTY_HISTORY);
  }, [load]);

  // Falha na primeira página recomeça; nas seguintes repete a mesma página.
  const retry = () =>
    loaded
      ? void load(history.nextCursor, history)
      : void load(null, EMPTY_HISTORY);

  return (
    <div
      style={{
        display: "flex",
        flexDirection: "column",
        gap: "var(--space-5)",
      }}
    >
      <h2 className="hv-text-h2" style={{ margin: 0 }}>
        {t.title}
      </h2>

      {failed && (
        <Alert tone="danger" title={t.loadFailed}>
          <Button variant="secondary" onClick={retry} disabled={loading}>
            {en.common.tryAgain}
          </Button>
        </Alert>
      )}

      {!loaded && loading && <output>{en.common.loading}</output>}

      {loaded && history.jobs.length === 0 && (
        <Alert tone="info" title={t.title}>
          {t.empty} <Link to="/projects">{en.nav.projects}</Link>
        </Alert>
      )}

      {history.jobs.length > 0 && (
        <Card>
          <div style={{ overflowX: "auto" }}>
            <table>
              <caption>{t.caption}</caption>
              <thead>
                <tr>
                  <th scope="col">{t.project}</th>
                  <th scope="col">{t.status}</th>
                  <th scope="col">{t.created}</th>
                  <th scope="col">{t.finished}</th>
                  <th scope="col">{t.details}</th>
                </tr>
              </thead>
              <tbody>
                {history.jobs.map((job) => (
                  <tr key={job.id}>
                    <td>{job.project}</td>
                    <td>
                      <Badge tone={jobStatusTone(job.status)}>
                        {jobStatusLabel(job.status)}
                      </Badge>
                    </td>
                    <td>{formatDate(job.createdAt)}</td>
                    <td>{formatDate(job.finishedAt)}</td>
                    <td>
                      <Link
                        to={jobPath(job.id)}
                        aria-label={t.openLabel(job.project)}
                      >
                        {t.open}
                      </Link>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          {history.nextCursor && !failed && (
            <div style={{ marginTop: "var(--space-4)" }}>
              <Button
                variant="secondary"
                onClick={() => void load(history.nextCursor, history)}
                disabled={loading}
                loading={loading}
              >
                {t.loadMore}
              </Button>
            </div>
          )}
        </Card>
      )}
    </div>
  );
}
