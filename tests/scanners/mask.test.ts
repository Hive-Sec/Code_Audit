import { describe, expect, test } from "bun:test";
import { maskEvidence, maskSecret } from "../../src/scanners/mask";
import { FAKE_AWS_KEY_ABCD, FAKE_GH_PAT_SEQ } from "../helpers/fake-secrets";

const AWS = FAKE_AWS_KEY_ABCD;
const GH = FAKE_GH_PAT_SEQ;
const RANDOM = "9f8b7c6d5e4f3a2b1c0d9e8f7a6b5c4d";

describe("maskSecret (T-03, RF-FND-04)", () => {
  test("keeps only the start and the end", () => {
    expect(maskSecret(AWS)).toBe("AK***OP");
    expect(maskSecret(GH)).toBe("gh***45");
  });

  test("never returns the value, not even for short input", () => {
    for (const v of ["a", "abc", "1234567", AWS, GH, RANDOM]) {
      const m = maskSecret(v);
      expect(m).not.toBe(v);
      // o miolo do valor nunca reaparece na máscara
      if (v.length >= 8) expect(m).not.toContain(v.slice(3, -3));
    }
    expect(maskSecret("abc")).toBe("***");
    expect(maskSecret("")).toBe("");
  });
});

describe("maskEvidence (RNF-09)", () => {
  test("masks a credential inside a line of code", () => {
    const line = `key = "${AWS}" # nao comitar`;
    const masked = maskEvidence(line);
    expect(masked).not.toContain(AWS);
    expect(masked).toBe('key = "AK***OP" # nao comitar');
  });

  test("masks a long random token without a known prefix", () => {
    const masked = maskEvidence(`token: ${RANDOM}`);
    expect(masked).not.toContain(RANDOM);
    expect(masked).toContain("9f***4d");
  });

  test("leaves ordinary code and prose alone", () => {
    const text =
      "resolveInScope(path) valida o caminho antes de ler o arquivo, entao o diretorio raiz nunca escapa";
    expect(maskEvidence(text)).toBe(text);
  });

  test("is idempotent: an already masked snippet does not change", () => {
    const once = maskEvidence(`key = "${AWS}"`);
    expect(maskEvidence(once)).toBe(once);
  });

  test("masks every secret in a multi-line snippet", () => {
    const text = `${AWS}\n${GH}\n${RANDOM}`;
    const masked = maskEvidence(text);
    for (const v of [AWS, GH, RANDOM]) expect(masked).not.toContain(v);
  });
});
