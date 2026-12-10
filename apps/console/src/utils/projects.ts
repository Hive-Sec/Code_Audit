// Apresentação da lista de projetos (GET /api/v1/projects), sem DOM.
import type { Project, ProjectList } from "../api/types";

const UNITS = ["B", "KB", "MB", "GB", "TB"] as const;

/** Tamanho legível em base 1024 (ex.: 1536 → "1.5 KB"). */
export function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes < 0) return "—";
  let value = bytes;
  let unit = 0;
  while (value >= 1024 && unit < UNITS.length - 1) {
    value /= 1024;
    unit++;
  }
  const digits = unit === 0 || value >= 10 ? 0 : 1;
  return `${value.toFixed(digits)} ${UNITS[unit]}`;
}

/** Commit curto (7 caracteres); `snapshot:<sha256>` vira `snapshot:<7>`. */
export function shortCommit(sha: string | null): string | null {
  if (!sha) return null;
  const snapshot = /^snapshot:([0-9a-f]+)$/i.exec(sha);
  if (snapshot) return `snapshot:${(snapshot[1] as string).slice(0, 7)}`;
  return sha.slice(0, 7);
}

export function projectReviewPath(name: string): string {
  return `/projects/${encodeURIComponent(name)}/review`;
}

export type ProjectsView =
  | { kind: "missing" }
  | { kind: "empty" }
  | { kind: "list"; projects: Project[] };

/** Diretório não montado é aviso próprio, não lista vazia. */
export function projectsView(data: ProjectList): ProjectsView {
  if (data.warning === "projects_dir_missing") return { kind: "missing" };
  if (data.projects.length === 0) return { kind: "empty" };
  return { kind: "list", projects: data.projects };
}
