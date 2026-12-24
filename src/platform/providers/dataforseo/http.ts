import { gunzipSync } from "node:zlib";
import { exchange, type Limits, type Received, TransportError } from "@/platform/providers/http";
import { StepError } from "@/platform/runs/steps";
import { testProviderUrl } from "@/platform/start";

export { type Received, TransportError } from "@/platform/providers/http";

const HOST = "https://api.dataforseo.com";
/** The one place the requests go to. Credentials are sealed for it, so those of the tests never open for the real one. */
export const providerOrigin = () => testProviderUrl() ?? HOST;

const MB = 1024 * 1024;
export const LIMITS: Limits = { received: 20 * MB, unpacked: 100 * MB };
/** The provider gives up on an immediate call after 120 s. */
export const LIVE_MS = 150_000;
export const FREE_MS = 30_000;

export type Login = { login: string; password: string };
type Options = { method?: "GET" | "POST"; body?: unknown; timeoutMs?: number; limits?: Limits };

export const send = ({ login, password }: Login, path: string, { timeoutMs = FREE_MS, limits = LIMITS, ...options }: Options = {}): Promise<Received> =>
  exchange(new URL(`/v3/${path}`, providerOrigin()), { ...options, timeoutMs, limits, authorization: `Basic ${Buffer.from(`${login}:${password}`).toString("base64")}` });

const PICTURE: Limits = { received: 10 * MB, unpacked: 10 * MB };
const SIGNS: [type: string, sign: RegExp][] = [["image/png", /^\x89PNG/], ["image/jpeg", /^\xff\xd8\xff/], ["image/webp", /^RIFF[^]{4}WEBP/]];
type Picture = { type: string; bytes: Buffer };

/** A picture the provider made and keeps on its own host, which needs no password. An address anywhere else is not asked for. */
export async function fetchPicture(address: string): Promise<Picture> {
  const id = /^https:\/\/api\.dataforseo\.com\/cdn\/screenshot\/([\w-]{1,100})$/.exec(address)?.[1];
  if (!id) throw new StepError("unit", "not_understood");
  const { httpStatus, packed } = await exchange(new URL(`/cdn/screenshot/${id}`, providerOrigin()), { timeoutMs: FREE_MS, limits: PICTURE }).catch((error: unknown) => {
    throw error instanceof TransportError ? new StepError("retry", error.code) : error;
  });
  const bytes = gunzipSync(packed, { maxOutputLength: PICTURE.unpacked });
  // What it is, is read from the bytes: only these three are ever shown.
  const type = SIGNS.find(([, sign]) => sign.test(bytes.subarray(0, 12).toString("latin1")))?.[0];
  if (httpStatus !== 200 || !type) throw new StepError("unit", "not_understood");
  return { type, bytes };
}
