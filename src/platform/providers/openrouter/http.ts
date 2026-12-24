import { exchange, type Limits } from "@/platform/providers/http";
import { testModelUrl } from "@/platform/start";

const HOST = "https://openrouter.ai";
/** The one place the requests go to. The key is sealed for it, so one of the tests never opens for the real one. */
export const modelOrigin = () => testModelUrl() ?? HOST;

const MB = 1024 * 1024;
const ANSWER: Limits = { received: 5 * MB, unpacked: 5 * MB };
/** The lists hold every model there is; one of them takes over a megabyte. */
const LIST: Limits = { received: 20 * MB, unpacked: 50 * MB };
/** The worker waits a little longer for this before it stops. */
export const ANSWER_MS = 150_000;

const address = (path: string) => new URL(`/api/v1/${path}`, modelOrigin());

export const postQuestion = (key: string, body: unknown, timeoutMs = ANSWER_MS) => exchange(address("chat/completions"), { method: "POST", authorization: `Bearer ${key}`, body, timeoutMs, limits: ANSWER });
/** Free. */
export const getKey = (key: string, timeoutMs: number) => exchange(address("key"), { authorization: `Bearer ${key}`, timeoutMs, limits: ANSWER });
/** Free, and public, so the key stays here. */
export const getList = (path: string) => exchange(address(path), { timeoutMs: 20_000, limits: LIST });
