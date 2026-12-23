import { randomBytes } from "node:crypto";
import { afterEach, describe, expect, it, vi } from "vitest";
import { decryptSecret, encryptSecret, type SecretBinding } from "./secrets";

const key = () => randomBytes(32).toString("base64");
const keys = (value: string) => vi.stubEnv("ENCRYPTION_KEYS", value);
const at: SecretBinding = { table: "app_setting", row: "a", field: "password", context: ["smtp.example.com", 587] };

describe("secrets", () => {
  afterEach(() => vi.unstubAllEnvs());

  it("round-trips and never stores the plaintext", () => {
    keys(`k1:${key()}`);
    const stored = encryptSecret("app-password-123", at);
    expect(stored).toMatch(/^v1\.k1\./);
    expect(stored).not.toContain("app-password");
    expect(decryptSecret(stored, at)).toBe("app-password-123");
    expect(encryptSecret("same", at)).not.toBe(encryptSecret("same", at));
  });

  it("refuses a value moved to another row, field or server, or tampered with", () => {
    keys(`k1:${key()}`);
    const stored = encryptSecret("secret", at);
    const elsewhere: SecretBinding[] = [{ ...at, row: "b" }, { ...at, field: "key" }, { ...at, context: ["smtp.thief.example", 587] }, { ...at, context: ["smtp.example.com", 465] }, { ...at, context: undefined }, { ...at, row: 'a","password' }];
    for (const other of elsewhere) expect(() => decryptSecret(stored, other)).toThrow();
    const parts = stored.split(".");
    parts[3] = Buffer.from("tampered").toString("base64url");
    expect(() => decryptSecret(parts.join("."), at)).toThrow();
  });

  it("encrypts with the first key and still decrypts with older ones", () => {
    const old = key();
    keys(`k1:${old}`);
    const stored = encryptSecret("secret", at);
    keys(`k2:${key()},k1:${old}`);
    expect(decryptSecret(stored, at)).toBe("secret");
    expect(encryptSecret("secret", at)).toMatch(/^v1\.k2\./);
  });

  it("rejects missing, malformed and made-up keys", () => {
    keys("");
    expect(() => encryptSecret("x", at)).toThrow("ENCRYPTION_KEYS is not set");
    for (const bad of ["k1:dG9vc2hvcnQ=", `k1:${key()}:x`, key(), `k1:${Buffer.alloc(32).toString("base64")}`]) {
      keys(bad);
      expect(() => encryptSecret("x", at), bad.slice(0, 3)).toThrow("32 random bytes");
    }
    const same = key();
    keys(`k1:${same},k1:${same}`);
    expect(() => encryptSecret("x", at)).toThrow("duplicate");
  });
});
