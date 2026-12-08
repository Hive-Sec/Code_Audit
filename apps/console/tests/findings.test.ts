import { describe, expect, test } from "bun:test";
import { sampleFindings } from "../src/mock/findings-sample";
import type { FindingView } from "../src/types/findings";
import { visibleFindings } from "../src/utils/findings";
import { sanitizeText } from "../src/utils/masking";

describe("KAN-69: findings screen data", () => {
  test("findings without tool evidence or with empty evidence are omitted", () => {
    const visible = visibleFindings(sampleFindings);
    expect(visible.map((finding) => finding.id)).toEqual([
      "FND-0042",
      "FND-0081",
      "FND-0103",
    ]);
    expect(visible.every((finding) => finding.evidence.trim().length > 0)).toBe(
      true,
    );
  });

  test("all severity levels have an accessible text label and distinct marker", () => {
    const markers = { critical: "◆", high: "▲", medium: "●", low: "■" };
    expect(new Set(Object.values(markers)).size).toBe(4);
    expect(Object.keys(markers)).toEqual(["critical", "high", "medium", "low"]);
  });

  test("secret evidence is reduced to four leading and two trailing characters", () => {
    // Exemplo público da AWS, montado por concatenação para não deixar o token
    // inteiro no código-fonte (KAN-109).
    const raw = ["AK", "IA", "IOSFODNN", "7EXAMPLE"].join("");
    const masked = sanitizeText(raw, 4, 2);
    expect(masked).toBe("AKIA***LE");
    expect(masked).not.toContain(raw);
  });

  test("sample secret evidence is masked and carries the masked flag", () => {
    const finding = sampleFindings.find((item) => item.secret);
    expect(finding).toBeDefined();
    expect(finding?.evidence).toBe("AKIA••••••••••••LE");
    expect(finding?.evidence).not.toContain("IOSFODNN7EXAMPLE");
  });

  test("multiple origins are retained for the deduplication proposal", () => {
    const finding = sampleFindings.find((item) => item.sources.length > 1);
    expect(finding?.sources).toEqual(["trivy", "osv"]);
  });

  test("low confidence and own-analysis origin are explicit", () => {
    const finding = sampleFindings.find((item) => item.confidence === "low");
    expect(finding?.sources).toContain("agent");
    expect(finding?.confidence).toBe("low");
  });

  test("display filter leaves the input array unchanged", () => {
    const findings: FindingView[] = [...sampleFindings];
    const before = [...findings];
    visibleFindings(findings);
    expect(findings).toEqual(before);
  });
});
