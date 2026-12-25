import { type IncomingHttpHeaders, request as httpRequest } from "node:http";
import { request as httpsRequest } from "node:https";
import { createGunzip, gunzipSync, gzipSync } from "node:zlib";

// How a provider's client talks to its own fixed host. Nothing else may use it (guards.test.ts): an address a person typed
// goes through the network guard.

/** `sent` false: the provider certainly did not get the request, so it can be repeated. */
export class TransportError extends Error {
  constructor(
    readonly code: "not_sent" | "no_answer" | "too_large" | "not_understood",
    readonly sent: boolean,
  ) {
    super(code);
  }
}

/** Bytes as they come and as they unpack. */
export type Limits = { received: number; unpacked: number };
export type Received = { httpStatus: number; headers: IncomingHttpHeaders; json: unknown; bytes: number; packed: Buffer };
/** An answer with its status, packed to be kept. `secret`, sent in the address, is left out where a page of an error repeats it. */
export function withStatus({ httpStatus, packed }: Pick<Received, "httpStatus" | "packed">, secret?: string) {
  let body = gunzipSync(packed).toString("utf8");
  if (secret) for (const said of [secret, encodeURIComponent(secret)]) body = body.replaceAll(said, "[key]");
  const text = Buffer.from(JSON.stringify({ status: httpStatus, body }));
  return { packed: gzipSync(text), bytes: text.length };
}
type Options = { method?: "GET" | "POST"; authorization?: string; body?: unknown; /** Instead of `body`: sent as a web form. */ form?: URLSearchParams; timeoutMs: number; limits: Limits };

/**
 * One request. Follows no redirect, because that would send a paid order and the password again. The bytes are counted as
 * they come and as they unpack, and both stop at the limit. An error never carries what was sent or received.
 */
export function exchange(url: URL, { method = "GET", authorization, body, form, timeoutMs, limits }: Options): Promise<Received> {
  const { promise, resolve, reject } = Promise.withResolvers<Received>();
  const payload = form ? Buffer.from(form.toString()) : body === undefined ? undefined : Buffer.from(JSON.stringify(body));
  const secure = url.protocol === "https:";
  let sent = false;
  const request = (secure ? httpsRequest : httpRequest)(url, {
    method,
    // A connection of its own: on a kept one nobody could tell whether the request had left.
    agent: false,
    headers: {
      ...(authorization && { authorization }),
      "accept-encoding": "gzip",
      ...(payload && { "content-type": form ? "application/x-www-form-urlencoded" : "application/json", "content-length": payload.length }),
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
        resolve({ httpStatus: response.statusCode ?? 0, headers: response.headers, json: JSON.parse(text.toString("utf8")), bytes, packed: gzipSync(text) });
      } catch {
        // A gateway answers in HTML: its status still says something, and only the status.
        resolve({ httpStatus: response.statusCode ?? 0, headers: response.headers, json: null, bytes, packed: gzipSync(text) });
      }
    });
  });
  request.end(payload);
  return promise;
}
