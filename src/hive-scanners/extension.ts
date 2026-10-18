import type { Type } from "@earendil-works/pi-ai";
import { type ExtensionAPI, defineTool } from "@earendil-works/pi-coding-agent";
import type { Handlers } from "./handlers";
import {
  CoverageRecordParams,
  FindingRecordParams,
  InjectionRecordParams,
  JobFinishParams,
  JobProgressParams,
  ScanResultsParams,
  ScanRunParams,
  TOOL_NAMES,
} from "./schemas";

export { TOOL_NAMES };
export const EXTENSION_SCHEMA_VERSION = "1.0.0";

const asText = (value: unknown) => ({
  content: [{ type: "text" as const, text: JSON.stringify(value) }],
  details: undefined,
});

function tool(
  name: (typeof TOOL_NAMES)[number],
  description: string,
  parameters: ReturnType<typeof Type.Object>,
  run: (input: unknown) => Promise<unknown>,
) {
  return defineTool({
    name,
    label: name,
    description,
    parameters,
    async execute(_id, params) {
      return asText(await run(params));
    },
  });
}

/** Fábrica da extensão: o worker injeta os handlers já ligados ao job. */
export function createHiveScanners(handlers: Handlers) {
  return function hiveScanners(pi: ExtensionAPI) {
    pi.registerTool(
      tool(
        "scan_results",
        "Read normalized, masked scanner findings (paged).",
        ScanResultsParams,
        (i) => handlers.scanResults(i),
      ),
    );
    pi.registerTool(
      tool(
        "scan_run",
        "Re-run a fixed scanner profile over the confirmed scope.",
        ScanRunParams,
        (i) => handlers.scanRun(i),
      ),
    );
    pi.registerTool(
      tool(
        "finding_record",
        "Record a finding. Refused without evidence quoted from the cited lines.",
        FindingRecordParams,
        (i) => handlers.findingRecord(i),
      ),
    );
    pi.registerTool(
      tool(
        "coverage_record",
        "Record one surface area checked against one skill, with its result.",
        CoverageRecordParams,
        (i) => handlers.coverageRecord(i),
      ),
    );
    pi.registerTool(
      tool(
        "injection_record",
        "Record a prompt-injection attempt by position and kind only.",
        InjectionRecordParams,
        (i) => handlers.injectionRecord(i),
      ),
    );
    pi.registerTool(
      tool(
        "job_progress",
        "Report progress using closed codes.",
        JobProgressParams,
        (i) => handlers.jobProgress(i),
      ),
    );
    pi.registerTool(
      tool(
        "job_finish",
        "End the analysis with a closed reason.",
        JobFinishParams,
        (i) => handlers.jobFinish(i),
      ),
    );
  };
}
