export type RepositoryState =
  | "connected"
  | "scanning"
  | "permission-required"
  | "empty"
  | "too-large"
  | "unsupported";

export interface RepositoryView {
  id: string;
  name: string;
  visibility: "private" | "public";
  state: RepositoryState;
  lastScan: string | null;
}
