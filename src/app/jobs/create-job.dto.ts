import { IsIn, IsString, Matches } from "class-validator";

// Listas fechadas: nenhum texto livre chega ao job (spec, seção 8).
export class CreateJobDto {
  @IsString()
  @Matches(/^[0-9a-f]{40}$/)
  commitSha!: string;

  @IsIn(["scan", "fix"])
  mode!: "scan" | "fix";
}
