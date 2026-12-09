import { Link } from "react-router";
import { en } from "../i18n/en";
import type { RepositoryState } from "../types/repositories";
import {
  REPOSITORY_ERROR,
  REPOSITORY_STATE_LABEL,
  sampleRepositories,
} from "../utils/repositories";

const STATE_TONE: Record<
  RepositoryState,
  "critical" | "low" | "medium" | "neutral" | "success"
> = {
  connected: "success",
  scanning: "low",
  "permission-required": "critical",
  empty: "medium",
  "too-large": "medium",
  unsupported: "neutral",
};

export default function RepositoriesScreen() {
  const { Alert, Badge, Card } = window.HiveUI;

  return (
    <div
      style={{
        display: "flex",
        flexDirection: "column",
        gap: "var(--space-5)",
      }}
    >
      <Alert tone="info" title="Sample repository dashboard">
        These entries demonstrate repository states; this console is not yet
        connected to the repository API.
      </Alert>

      <ul
        aria-label="Repositories"
        style={{
          display: "flex",
          flexDirection: "column",
          gap: "var(--space-4)",
          listStyle: "none",
          margin: 0,
          padding: 0,
        }}
      >
        {sampleRepositories.map((repository) => {
          const error = REPOSITORY_ERROR[repository.state];
          return (
            <li key={repository.id}>
              <Card
                title={repository.name}
                actions={
                  <div style={{ display: "flex", gap: "var(--space-2)" }}>
                    <Badge tone={STATE_TONE[repository.state]}>
                      {REPOSITORY_STATE_LABEL[repository.state]}
                    </Badge>
                    <Badge tone="neutral">{repository.visibility}</Badge>
                  </div>
                }
              >
                <p>Last scan: {repository.lastScan ?? "Never scanned"}</p>
                {repository.state === "connected" && (
                  <Link
                    to={`/repos/${encodeURIComponent(repository.id)}/review`}
                  >
                    {en.repositories.configureReview}
                  </Link>
                )}
                {error && (
                  <Alert
                    tone={
                      repository.state === "permission-required"
                        ? "danger"
                        : "warning"
                    }
                    title={REPOSITORY_STATE_LABEL[repository.state]}
                  >
                    {error}
                  </Alert>
                )}
              </Card>
            </li>
          );
        })}
      </ul>
    </div>
  );
}
