import { describe, expect, test } from "bun:test";
import { createVerify, generateKeyPairSync } from "node:crypto";
import { signAppJwt } from "../../src/app/github/app-jwt";

const { privateKey, publicKey } = generateKeyPairSync("rsa", {
  modulusLength: 2048,
});
const PEM = privateKey.export({ type: "pkcs1", format: "pem" }) as string;

function decode(part: string): unknown {
  return JSON.parse(Buffer.from(part, "base64url").toString("utf8"));
}

describe("GitHub App JWT (KAN-43)", () => {
  test("produces a JWT with header, claims and a signature that verifies against the public key", () => {
    const now = new Date("2026-01-01T00:00:00Z");
    const jwt = signAppJwt(PEM, "999", now);
    const [header, payload, signature] = jwt.split(".");

    expect(decode(header)).toEqual({ alg: "RS256", typ: "JWT" });
    expect(decode(payload)).toEqual({
      iat: Math.floor(now.getTime() / 1000) - 60,
      exp: Math.floor(now.getTime() / 1000) + 9 * 60,
      iss: "999",
    });

    const verifier = createVerify("RSA-SHA256");
    verifier.update(`${header}.${payload}`);
    expect(
      verifier.verify(publicKey, Buffer.from(signature, "base64url")),
    ).toBe(true);
  });

  test("iat is issued slightly in the past to absorb clock drift, and exp stays under GitHub's 10 minute cap", () => {
    const now = new Date("2026-06-15T10:00:00Z");
    const jwt = signAppJwt(PEM, "1", now);
    const payload = decode(jwt.split(".")[1] as string) as {
      iat: number;
      exp: number;
    };
    const nowSec = Math.floor(now.getTime() / 1000);
    expect(payload.iat).toBeLessThan(nowSec);
    expect(payload.exp - payload.iat).toBeLessThanOrEqual(10 * 60);
  });

  test("a tampered signature no longer verifies", () => {
    const jwt = signAppJwt(PEM, "1", new Date());
    const [header, payload, signature] = jwt.split(".");
    const tampered = Buffer.from(signature, "base64url");
    tampered[0] = tampered[0] ^ 0xff;
    const verifier = createVerify("RSA-SHA256");
    verifier.update(`${header}.${payload}`);
    expect(verifier.verify(publicKey, tampered)).toBe(false);
  });
});
