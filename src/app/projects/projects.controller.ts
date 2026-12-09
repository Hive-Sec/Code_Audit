/**
 * Lista dos projetos locais (KAN-111). Só leitura: a criação de job a partir
 * de um projeto fica para a fase C do console.
 */
import { Controller, Get, Inject, UseFilters, UseGuards } from "@nestjs/common";
import { ApiErrorFilter } from "../auth/api-error";
import { SessionGuard } from "../auth/guards";
import { type AppConfig, CONFIG } from "../config/config";
import { ProjectError, type ProjectSummary, listProjects } from "./projects";

@Controller("api/v1/projects")
@UseFilters(ApiErrorFilter)
@UseGuards(SessionGuard)
export class ProjectsController {
  constructor(@Inject(CONFIG) private readonly config: AppConfig) {}

  @Get()
  async list(): Promise<{ projects: ProjectSummary[]; warning?: string }> {
    try {
      return { projects: await listProjects(this.config.projectsDir) };
    } catch (e) {
      // Diretório não montado é estado esperado da instalação, não erro.
      if (e instanceof ProjectError && e.code === "projects_dir_missing") {
        return { projects: [], warning: "projects_dir_missing" };
      }
      throw e;
    }
  }
}
