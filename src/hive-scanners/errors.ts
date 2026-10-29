export type RefusalCode =
  | "invalid_params"
  | "out_of_scope"
  | "credential_file"
  | "excluded_file"
  | "no_evidence"
  | "limit_reached"
  | "job_finished";

export class ToolRefusal extends Error {
  constructor(
    readonly code: RefusalCode,
    message: string,
  ) {
    super(`${code}: ${message}`);
    this.name = "ToolRefusal";
  }
}
