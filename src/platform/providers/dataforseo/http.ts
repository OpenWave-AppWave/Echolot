import { request as httpRequest } from "node:http";
import { request as httpsRequest } from "node:https";
import { createGunzip, gzipSync } from "node:zlib";
import { testProviderUrl } from "@/platform/start";

const HOST = "https://api.dataforseo.com";
/** The one place the requests go to. Credentials are sealed for it, so those of the tests never open for the real one. */
export const providerOrigin = () => testProviderUrl() ?? HOST;

const MB = 1024 * 1024;
export const LIMITS = { received: 20 * MB, unpacked: 100 * MB };
/** The provider gives up on an immediate call after 120 s. */
export const LIVE_MS = 150_000;
export const FREE_MS = 30_000;

export type Login = { login: string; password: string };
/** `sent` false: the provider certainly did not get the request, so it can be repeated. */
export class TransportError extends Error {
  constructor(
    readonly code: "not_sent" | "no_answer" | "too_large" | "not_understood",
    readonly sent: boolean,
  ) {
    super(code);
  }
}

export type Received = { httpStatus: number; json: unknown; bytes: number; packed: Buffer };
type Options = { method?: "GET" | "POST"; body?: unknown; timeoutMs?: number; limits?: typeof LIMITS };

/**
 * One request. Follows no redirect, because that would send a paid order and the password again. The bytes are counted as
 * they come and as they unpack, and both stop at the limit. An error never carries what was sent or received.
 */
export function send({ login, password }: Login, path: string, { method = "GET", body, timeoutMs = FREE_MS, limits = LIMITS }: Options = {}): Promise<Received> {
  const url = new URL(`/v3/${path}`, providerOrigin());
  const { promise, resolve, reject } = Promise.withResolvers<Received>();
  const payload = body === undefined ? undefined : Buffer.from(JSON.stringify(body));
  const secure = url.protocol === "https:";
  let sent = false;
  const request = (secure ? httpsRequest : httpRequest)(url, {
    method,
    // A connection of its own: on a kept one nobody could tell whether the request had left.
    agent: false,
    headers: {
      authorization: `Basic ${Buffer.from(`${login}:${password}`).toString("base64")}`,
      "accept-encoding": "gzip",
      ...(payload && { "content-type": "application/json", "content-length": payload.length }),
    },
  });
  const fail = (code: TransportError["code"]) => {
    clearTimeout(timer);
    reject(new TransportError(sent ? code : "not_sent", sent));
    request.destroy();
  };
  const timer = setTimeout(() => fail("no_answer"), timeoutMs);
  request.on("socket", (socket) => socket.once(secure ? "secureConnect" : "connect", () => (sent = true)));
  request.on("error", () => fail("no_answer"));
  request.on("response", (response) => {
    const encoding = response.headers["content-encoding"] ?? "identity";
    if (encoding !== "gzip" && encoding !== "identity") return fail("not_understood");
    let received = 0;
    response.on("data", (chunk: Buffer) => (received += chunk.length) > limits.received && fail("too_large"));
    response.on("error", () => fail("no_answer"));
    response.on("aborted", () => fail("no_answer"));
    const plain = encoding === "gzip" ? response.pipe(createGunzip()) : response;
    const chunks: Buffer[] = [];
    let bytes = 0;
    plain.on("data", (chunk: Buffer) => {
      bytes += chunk.length;
      if (bytes > limits.unpacked) {
        plain.destroy();
        return fail("too_large");
      }
      chunks.push(chunk);
    });
    plain.on("error", () => fail("not_understood"));
    plain.on("end", () => {
      if (!response.complete) return fail("no_answer");
      clearTimeout(timer);
      const text = Buffer.concat(chunks);
      try {
        resolve({ httpStatus: response.statusCode ?? 0, json: JSON.parse(text.toString("utf8")), bytes, packed: gzipSync(text) });
      } catch {
        // A gateway answers in HTML: its status still says something, and only the status.
        resolve({ httpStatus: response.statusCode ?? 0, json: null, bytes, packed: gzipSync(text) });
      }
    });
  });
  request.end(payload);
  return promise;
}
