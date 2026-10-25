import { describe, expect, test } from "bun:test";
import {
  type InstallationTokenDeps,
  InstallationTokenError,
  READ_ONLY_PERMISSIONS,
  mintInstallationToken,
} from "../../src/app/github/installation-token";

function stubDeps(
  overrides: Partial<InstallationTokenDeps> = {},
): InstallationTokenDeps {
  return {
    signAppJwt: () => "stub-app-jwt",
    requestAccessToken: async () => ({
      status: 201,
      json: { token: "ghs_abc123", expires_at: "2026-01-01T01:00:00Z" },
    }),
    ...overrides,
  };
}

describe("GitHub installation token (KAN-43)", () => {
  test("mints a token scoped to exactly one repository with read-only permissions", async () => {
    let seen: { installationId: string; body: unknown } | undefined;
    const deps = stubDeps({
      requestAccessToken: async (_jwt, installationId, body) => {
        seen = { installationId, body };
        return {
          status: 201,
          json: { token: "ghs_abc123", expires_at: "2026-01-01T01:00:00Z" },
        };
      },
    });

    const result = await mintInstallationToken(
      { installationId: "inst-1", repositoryId: 42 },
      deps,
    );

    expect(result).toEqual({
      token: "ghs_abc123",
      expiresAt: new Date("2026-01-01T01:00:00Z"),
    });
    expect(seen).toEqual({
      installationId: "inst-1",
      body: { repository_ids: [42], permissions: READ_ONLY_PERMISSIONS },
    });
  });

  test("never asks for write permission on content (D-11: write is the publisher's job)", () => {
    expect(Object.values(READ_ONLY_PERMISSIONS)).toEqual(["read", "read"]);
  });

  test("rejects when github denies the request", async () => {
    const deps = stubDeps({
      requestAccessToken: async () => ({ status: 403, json: {} }),
    });
    await expect(
      mintInstallationToken(
        { installationId: "inst-1", repositoryId: 1 },
        deps,
      ),
    ).rejects.toThrow(InstallationTokenError);
  });

  test("rejects a response with no usable expiration", async () => {
    const deps = stubDeps({
      requestAccessToken: async () => ({
        status: 201,
        json: { token: "ghs_abc123" },
      }),
    });
    await expect(
      mintInstallationToken(
        { installationId: "inst-1", repositoryId: 1 },
        deps,
      ),
    ).rejects.toThrow(InstallationTokenError);
  });

  test("rejects a response with no token string", async () => {
    const deps = stubDeps({
      requestAccessToken: async () => ({
        status: 201,
        json: { expires_at: "2026-01-01T01:00:00Z" },
      }),
    });
    await expect(
      mintInstallationToken(
        { installationId: "inst-1", repositoryId: 1 },
        deps,
      ),
    ).rejects.toThrow(InstallationTokenError);
  });
});
