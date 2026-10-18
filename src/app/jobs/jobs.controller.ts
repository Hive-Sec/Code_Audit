import { Body, Controller, Post } from "@nestjs/common";
import { CreateJobDto } from "./create-job.dto";

// Esqueleto: só demonstra a validação de entrada. A criação real do job vem com o
// orquestrador (E06); por ora devolve o que foi aceito.
@Controller("v1/jobs")
export class JobsController {
  @Post("validate")
  validate(@Body() body: CreateJobDto) {
    return { commitSha: body.commitSha, mode: body.mode };
  }
}
