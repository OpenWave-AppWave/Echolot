import { createCipheriv, createDecipheriv, randomBytes } from "node:crypto";

// Stored form: v1.<keyId>.<iv>.<ciphertext>.<tag>, base64url.
const FORMAT = "v1";
type Key = { id: string; key: Buffer };

/**
 * Where a secret lives and what it is for. A value opens only for the binding it was sealed with, so nobody who can write
 * to the database moves it to another row or points it at another server. `context`: the address it is sent to.
 */
export type SecretBinding = { table: string; row: string; field: string; context?: readonly (string | number)[] };
const aad = ({ table, row, field, context = [] }: SecretBinding) => Buffer.from(JSON.stringify([table, row, field, ...context]));

export function parseKeys(raw: string | undefined): Key[] {
  if (!raw) throw new Error("ENCRYPTION_KEYS is not set");
  const keys = raw.split(",").map((entry) => {
    const [, id, value] = /^([A-Za-z0-9]+):([A-Za-z0-9+/]{43}=)$/.exec(entry.trim()) ?? [];
    const key = Buffer.from(value ?? "", "base64");
    if (key.length !== 32 || new Set(key).size < 8) throw new Error("ENCRYPTION_KEYS entries must look like <id>:<base64 of 32 random bytes>");
    return { id, key };
  });
  if (new Set(keys.map((k) => k.id)).size !== keys.length) throw new Error("ENCRYPTION_KEYS has duplicate key ids");
  return keys;
}

let cache: { raw: string | undefined; keys: Key[] } | undefined;
function keys(): Key[] {
  const raw = process.env.ENCRYPTION_KEYS;
  if (cache && cache.raw === raw) return cache.keys;
  cache = { raw, keys: parseKeys(raw) };
  return cache.keys;
}

export function encryptSecret(plaintext: string, binding: SecretBinding): string {
  const { id, key } = keys()[0];
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", key, iv, { authTagLength: 16 });
  cipher.setAAD(aad(binding));
  const ciphertext = Buffer.concat([cipher.update(plaintext, "utf8"), cipher.final()]);
  return [FORMAT, id, iv.toString("base64url"), ciphertext.toString("base64url"), cipher.getAuthTag().toString("base64url")].join(".");
}

export function decryptSecret(stored: string, binding: SecretBinding): string {
  const [format, id, iv, ciphertext, tag] = stored.split(".");
  if (format !== FORMAT || !iv || !ciphertext || !tag) throw new Error("unsupported secret format");
  const entry = keys().find((k) => k.id === id);
  if (!entry) throw new Error(`no encryption key with id ${id}`);
  const decipher = createDecipheriv("aes-256-gcm", entry.key, Buffer.from(iv, "base64url"), { authTagLength: 16 });
  decipher.setAAD(aad(binding));
  decipher.setAuthTag(Buffer.from(tag, "base64url"));
  return Buffer.concat([decipher.update(Buffer.from(ciphertext, "base64url")), decipher.final()]).toString("utf8");
}
