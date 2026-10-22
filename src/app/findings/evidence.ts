import {
  createCipheriv,
  createDecipheriv,
  hkdfSync,
  randomBytes,
} from "node:crypto";

// RN-32: evidência curta fica criptografada; RN-33: o valor do segredo nunca chega
// aqui em claro — a máscara (KAN-34) já rodou antes. Layout gravado em evidence_enc:
// [12 bytes iv][16 bytes tag][texto cifrado].
const IV = 12;
const TAG = 16;
const INFO = "hive-evidence-v1";

export function parseMasterKey(hex: string): Buffer {
  if (!/^[0-9a-f]{64}$/i.test(hex)) {
    throw new Error("evidence master key must be 64 hex characters");
  }
  return Buffer.from(hex, "hex");
}

// ponytail: uma chave mestra única com derivação por tenant. Envelope de verdade
// (chave de dados por tenant cifrada pela mestra, tenants.key_ref) quando houver
// rotação de chave; hoje não há.
function tenantKey(masterKey: Buffer, tenantId: string): Buffer {
  return Buffer.from(hkdfSync("sha256", masterKey, tenantId, INFO, 32));
}

const aad = (tenantId: string, fingerprint: string) =>
  Buffer.from(`${tenantId}\u0000${fingerprint}`, "utf8");

export function sealEvidence(
  masterKey: Buffer,
  tenantId: string,
  fingerprint: string,
  plaintext: string,
): Buffer {
  const iv = randomBytes(IV);
  const cipher = createCipheriv(
    "aes-256-gcm",
    tenantKey(masterKey, tenantId),
    iv,
  );
  cipher.setAAD(aad(tenantId, fingerprint));
  const ct = Buffer.concat([cipher.update(plaintext, "utf8"), cipher.final()]);
  return Buffer.concat([iv, cipher.getAuthTag(), ct]);
}

export function openEvidence(
  masterKey: Buffer,
  tenantId: string,
  fingerprint: string,
  sealed: Buffer,
): string {
  const decipher = createDecipheriv(
    "aes-256-gcm",
    tenantKey(masterKey, tenantId),
    sealed.subarray(0, IV),
  );
  decipher.setAAD(aad(tenantId, fingerprint));
  decipher.setAuthTag(sealed.subarray(IV, IV + TAG));
  return Buffer.concat([
    decipher.update(sealed.subarray(IV + TAG)),
    decipher.final(),
  ]).toString("utf8");
}
