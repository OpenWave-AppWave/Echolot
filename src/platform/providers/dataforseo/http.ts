import { exchange, type Limits, type Received } from "@/platform/providers/http";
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
