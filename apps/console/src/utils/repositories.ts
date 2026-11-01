import type { RepositoryState, RepositoryView } from "../types/repositories";

export const sampleRepositories: RepositoryView[] = [
  {
    id: "repo-1",
    name: "hive-sec/code-audit",
    visibility: "private",
    state: "connected",
    lastScan: "2026-10-31 14:22 UTC",
  },
  {
    id: "repo-2",
    name: "hive-sec/sample-service",
    visibility: "private",
    state: "scanning",
    lastScan: "2026-11-01 13:40 UTC",
  },
  {
    id: "repo-3",
    name: "acme/private-api",
    visibility: "private",
    state: "permission-required",
    lastScan: null,
  },
  {
    id: "repo-4",
    name: "acme/empty-project",
    visibility: "public",
    state: "empty",
    lastScan: null,
  },
  {
    id: "repo-5",
    name: "acme/large-monorepo",
    visibility: "private",
    state: "too-large",
    lastScan: null,
  },
  {
    id: "repo-6",
    name: "acme/legacy-stack",
    visibility: "public",
    state: "unsupported",
    lastScan: null,
  },
];

export const REPOSITORY_STATE_LABEL: Record<RepositoryState, string> = {
  connected: "Connected",
  scanning: "Review running",
  "permission-required": "Permission required",
  empty: "Empty repository",
  "too-large": "Repository too large",
  unsupported: "Unsupported technology",
};

export const REPOSITORY_ERROR: Partial<Record<RepositoryState, string>> = {
  "permission-required":
    "This private repository is not accessible. Install the HIVE GitHub App for this repository and retry.",
  empty: "No source files were found on the selected branch.",
  "too-large":
    "The repository exceeds the configured review limit. Narrow the selected paths or request partial analysis.",
  unsupported:
    "No supported scanner or review skill is available for the detected technology.",
};
