import { generateKeyPairSync, verify } from "node:crypto";
import { afterAll, beforeAll, beforeEach, expect, it, vi } from "vitest";
import { startFakeGoogle } from "@/test/google/server";
import { parseKeyFile } from "./connection";
import { GoogleError } from "./errors";
import { listProperties, listSites, serviceToken } from "./index";
import { assertionFor } from "./tokens";

const { privateKey, publicKey } = generateKeyPairSync("rsa", { modulusLength: 2048, privateKeyEncoding: { type: "pkcs8", format: "pem" }, publicKeyEncoding: { type: "spki", format: "pem" } });
const FILE = { type: "service_account", client_email: "echolot@example.iam.gserviceaccount.com", private_key: privateKey, token_uri: "https://elsewhere.example/token" };
const account = parseKeyFile(JSON.stringify(FILE))!;
const read = (part: string) => JSON.parse(Buffer.from(part, "base64url").toString("utf8"));

let fake: Awaited<ReturnType<typeof startFakeGoogle>>;
beforeAll(async () => {
  fake = await startFakeGoogle();
});
beforeEach(() => {
  vi.stubEnv("BETTER_AUTH_URL", "http://localhost:3004");
  vi.stubEnv("GOOGLE_TEST_URL", fake.url);
  fake.control({ reset: true });
});
afterAll(() => fake.close());

it("[K.1] the request of a service account is signed with its key, for Google's own address, for reading only", () => {
  const [header, claims, signature] = assertionFor(account, 1_800_000_000_000).split(".");
  expect(verify("RSA-SHA256", Buffer.from(`${header}.${claims}`), publicKey, Buffer.from(signature, "base64url"))).toBe(true);
  expect(read(header)).toEqual({ alg: "RS256", typ: "JWT" });
  expect(read(claims)).toEqual({ iss: FILE.client_email, aud: "https://oauth2.googleapis.com/token", iat: 1_800_000_000, exp: 1_800_003_600, scope: "https://www.googleapis.com/auth/analytics.readonly https://www.googleapis.com/auth/webmasters.readonly" });
});

it("[K.1] an address in the key file is ignored, and only a service account's RSA key is taken", async () => {
  expect(account).toEqual({ email: FILE.client_email, privateKey });
  await serviceToken(account);
  expect(fake.asked).toEqual(["POST /token"]);
  const ec = generateKeyPairSync("ec", { namedCurve: "P-256", privateKeyEncoding: { type: "pkcs8", format: "pem" }, publicKeyEncoding: { type: "spki", format: "pem" } }).privateKey;
  for (const wrong of ["not json", "{}", JSON.stringify({ ...FILE, type: "authorized_user" }), JSON.stringify({ ...FILE, private_key: "not a key" }), JSON.stringify({ ...FILE, private_key: ec })]) expect(parseKeyFile(wrong)).toBeNull();
});

it("[K.1] an error says why and never carries the key, the request or the token", async () => {
  fake.control({ keyGone: true });
  const error = await serviceToken(account).catch((e: unknown) => e as GoogleError);
  expect(error).toMatchObject({ code: "google_key_refused", auth: true });
  const said = `${String(error)} ${JSON.stringify(error)} ${(error as Error).stack}`;
  for (const secret of [privateKey.slice(40, 80), "assertion", "access:"]) expect(said).not.toContain(secret);
});

it("lists what the account sees, and tells a lost access, a switched-off API and a used-up limit apart", async () => {
  fake.control({ service: { sites: ["sc-domain:kowalski.example"], properties: [{ id: "111", name: "Kowalski", uri: "https://kowalski.example" }] } });
  const token = await serviceToken(account);
  expect(await listSites(token)).toEqual(["sc-domain:kowalski.example"]);
  expect(await listProperties(token)).toEqual([{ property: "properties/111", name: "Kowalski" }]);
  fake.control({ apiOff: true });
  await expect(listSites(token)).rejects.toMatchObject({ code: "google_api_off", auth: false });
  fake.control({ apiOff: false, quota: true });
  await expect(listSites(token)).rejects.toMatchObject({ code: "too_many", auth: false });
  fake.control({ quota: false });
  await expect(listSites("not-a-token")).rejects.toMatchObject({ code: "google_no_access", auth: true });
});

it("the fake answers the search report with and without AI impressions", async () => {
  fake.control({ service: { sites: ["sc-domain:kowalski.example"] } });
  const ask = async () => (await fetch(`${fake.url}/google/webmasters/v3/sites/${encodeURIComponent("sc-domain:kowalski.example")}/searchAnalytics/query`, { method: "POST", headers: { authorization: "Bearer access:service" }, body: JSON.stringify({ scope: "generativeAi", dimensions: ["date"] }) })).json() as Promise<{ rows?: object[] }>;
  expect((await ask()).rows).toHaveLength(1);
  fake.control({ noAiRows: true });
  expect((await ask()).rows).toBeUndefined();
});
