import { describe, expect, test } from "bun:test";
import {
  MAX_SNIPPET_CHARS,
  MAX_SNIPPET_LINES,
  filterTranscriptEvent,
} from "../../src/app/transcript/filter";
import { FAKE_AWS_KEY_ABCD, FAKE_GH_PAT_ALPHA } from "../helpers/fake-secrets";

// KAN-51 (RN-34): o filtro mascara segredo e corta código até evidência curta.

describe("filterTranscriptEvent", () => {
  test("keeps plain text untouched when there is no secret and no snippet", () => {
    const filtered = filterTranscriptEvent({
      kind: "message",
      text: "reviewing src/app/auth/session.ts",
    });
    expect(filtered).toEqual({
      kind: "message",
      text: "reviewing src/app/auth/session.ts",
    });
  });

  test("masks a secret-looking token inside free text", () => {
    const filtered = filterTranscriptEvent({
      kind: "thought",
      text: `found token ${FAKE_GH_PAT_ALPHA} in config`,
    });
    expect(filtered.text).not.toContain(FAKE_GH_PAT_ALPHA);
    expect(filtered.text).toContain("gh***89");
  });

  test("a short code snippet passes through unmasked and untruncated", () => {
    const filtered = filterTranscriptEvent({
      kind: "tool_result",
      text: "read file",
      codeSnippet: { path: "src/a.ts", content: "const x = 1;\nconst y = 2;" },
    });
    expect(filtered.codeSnippet).toEqual({
      path: "src/a.ts",
      content: "const x = 1;\nconst y = 2;",
      truncated: false,
    });
  });

  test("a snippet longer than MAX_SNIPPET_LINES is cut and flagged truncated", () => {
    const lines = Array.from(
      { length: MAX_SNIPPET_LINES + 5 },
      (_, i) => `line ${i}`,
    );
    const filtered = filterTranscriptEvent({
      kind: "tool_result",
      text: "read file",
      codeSnippet: { path: "src/a.ts", content: lines.join("\n") },
    });
    expect(filtered.codeSnippet?.truncated).toBe(true);
    expect(filtered.codeSnippet?.content.split("\n")).toHaveLength(
      MAX_SNIPPET_LINES,
    );
  });

  test("a snippet with few long lines is cut by character count too", () => {
    const content = "x".repeat(MAX_SNIPPET_CHARS + 500);
    const filtered = filterTranscriptEvent({
      kind: "tool_result",
      text: "read file",
      codeSnippet: { path: "src/a.ts", content },
    });
    expect(filtered.codeSnippet?.truncated).toBe(true);
    expect(filtered.codeSnippet?.content.length).toBeLessThanOrEqual(
      MAX_SNIPPET_CHARS,
    );
  });

  test("a secret inside a code snippet is masked before truncation", () => {
    const filtered = filterTranscriptEvent({
      kind: "tool_result",
      text: "read file",
      codeSnippet: {
        path: ".env",
        content: FAKE_AWS_KEY_ABCD,
      },
    });
    expect(filtered.codeSnippet?.content).not.toContain(FAKE_AWS_KEY_ABCD);
  });

  test("the kind is preserved as-is", () => {
    expect(filterTranscriptEvent({ kind: "tool_call", text: "" }).kind).toBe(
      "tool_call",
    );
  });
});
