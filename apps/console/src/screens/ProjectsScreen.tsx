import { useCallback, useEffect, useState } from "react";
import { Link } from "react-router";
import { listProjects } from "../api/projects";
import type { ProjectList } from "../api/types";
import { en } from "../i18n/en";
import {
  formatBytes,
  projectReviewPath,
  projectsView,
  shortCommit,
} from "../utils/projects";

type Load =
  | { kind: "loading" }
  | { kind: "error" }
  | { kind: "ready"; data: ProjectList };

// Projetos do diretório montado (KAN-16 fase C, spec §5). Só leitura: o
// botão "Review" leva à configuração do Review do projeto.
export default function ProjectsScreen() {
  const { Alert, Badge, Button, Card } = window.HiveUI;
  const t = en.projects;
  const [load, setLoad] = useState<Load>({ kind: "loading" });

  const fetchProjects = useCallback(async () => {
    setLoad({ kind: "loading" });
    try {
      setLoad({ kind: "ready", data: await listProjects() });
    } catch {
      // 401 já foi redirecionado pelo cliente; o resto vira "Try again".
      setLoad({ kind: "error" });
    }
  }, []);

  useEffect(() => {
    void fetchProjects();
  }, [fetchProjects]);

  const view = load.kind === "ready" ? projectsView(load.data) : null;

  return (
    <div
      style={{
        display: "flex",
        flexDirection: "column",
        gap: "var(--space-5)",
      }}
    >
      <div>
        <h2 className="hv-text-h2" style={{ margin: 0 }}>
          {t.title}
        </h2>
        <p style={{ color: "var(--ink-muted)" }}>{t.intro}</p>
      </div>

      {load.kind === "loading" && <output>{en.common.loading}</output>}

      {load.kind === "error" && (
        <Alert tone="danger" title={t.loadFailed}>
          <Button variant="secondary" onClick={() => void fetchProjects()}>
            {en.common.tryAgain}
          </Button>
        </Alert>
      )}

      {view?.kind === "missing" && (
        <Alert tone="warning" title={t.missingTitle}>
          {t.missing}
        </Alert>
      )}

      {view?.kind === "empty" && (
        <Alert tone="info" title={t.title}>
          {t.empty}
        </Alert>
      )}

      {view?.kind === "list" && (
        <ul
          aria-label={t.listLabel}
          style={{
            display: "flex",
            flexDirection: "column",
            gap: "var(--space-4)",
            listStyle: "none",
            margin: 0,
            padding: 0,
          }}
        >
          {view.projects.map((project) => {
            const commit = shortCommit(project.head);
            return (
              <li key={project.name}>
                <Card
                  title={project.name}
                  actions={
                    <Badge tone={project.isGitRepo ? "success" : "neutral"}>
                      {project.isGitRepo ? t.git : t.notGit}
                    </Badge>
                  }
                >
                  <p>
                    {t.size} {formatBytes(project.sizeBytes)} ({t.sizeApprox})
                  </p>
                  {commit && (
                    <p>
                      {t.commit} <code>{commit}</code>
                    </p>
                  )}
                  <Link
                    to={projectReviewPath(project.name)}
                    aria-label={t.reviewLabel(project.name)}
                  >
                    {t.review}
                  </Link>
                </Card>
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}
