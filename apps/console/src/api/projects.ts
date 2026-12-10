// Projetos do diretório montado (GET /api/v1/projects, KAN-111).
import { request } from "./client";
import type { ProjectList } from "./types";

export function listProjects(): Promise<ProjectList> {
  return request<ProjectList>("/api/v1/projects");
}
