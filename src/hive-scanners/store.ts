import { appendFileSync, existsSync, mkdirSync, statSync } from "node:fs";
import { dirname } from "node:path";
import { ToolRefusal } from "./errors";

export interface StoreLimits {
  maxRecords: number;
  maxBytes: number;
}

/**
 * Buffer de trabalho do job: JSONL append-only no volume efêmero cifrado.
 * Só recebe conteúdo já mascarado. O volume é criado e descartado pela
 * infraestrutura do runner (KAN-35); aqui só existe o contrato do caminho.
 */
export class FindingStore {
  private records = 0;
  private truncated = false;

  constructor(
    readonly path: string,
    private readonly limits: StoreLimits,
  ) {
    mkdirSync(dirname(path), { recursive: true });
  }

  get isTruncated(): boolean {
    return this.truncated;
  }

  get count(): number {
    return this.records;
  }

  append(record: Record<string, unknown>): void {
    const line = `${JSON.stringify(record)}\n`;
    const size = existsSync(this.path) ? statSync(this.path).size : 0;
    if (
      this.truncated ||
      this.records >= this.limits.maxRecords ||
      size + Buffer.byteLength(line) > this.limits.maxBytes
    ) {
      if (!this.truncated) {
        this.truncated = true;
        appendFileSync(
          this.path,
          `${JSON.stringify({ kind: "truncated" })}\n`,
          {
            mode: 0o600,
          },
        );
      }
      throw new ToolRefusal(
        "limit_reached",
        "teto de findings do job atingido",
      );
    }
    appendFileSync(this.path, line, { mode: 0o600 });
    this.records += 1;
  }
}
