import { request as httpRequest, type IncomingHttpHeaders } from "node:http";
import { request as httpsRequest } from "node:https";
import type { Readable } from "node:stream";
import { createBrotliDecompress, createGunzip, createInflate, gunzipSync } from "node:zlib";
import { testWebsitesUrl } from "@/platform/start";
import { GuardError, resolvePublicHost } from "./net-guard";

// The app's own visit to a website somebody typed. It sends no cookie, no form and nothing about the app but its name.

export type WebsiteErrorCode = GuardError["code"] | "website_address_refused" | "certificate_expired" | "certificate_invalid" | "website_unreachable" | "connection_refused" | "website_too_slow" | "website_too_large" | "website_unreadable" | "redirect_loop" | "robots_refused";
export class WebsiteError extends Error {
  constructor(
    readonly code: WebsiteErrorCode,
    /** Where the way ended, for a person to see. */
    readonly address: string,
  ) {
    super(code);
  }
}

export type Hop = { address: string; status: number };
export type WebsiteAnswer = { asked: string; /** The redirects on the way. */ hops: Hop[]; address: string; status: number; headers: IncomingHttpHeaders; text: string; at: Date };

export const ROBOT_NAME = "Echolot";
const USER_AGENT = `Mozilla/5.0 (compatible; ${ROBOT_NAME}; +https://github.com/OpenWave-AppWave/Echolot)`;
const MB = 1024 * 1024;
const REDIRECTS = 5;
/** For one address of the way, from the question about its name to the last byte. */
const TIMEOUT_MS = 10_000;

type Options = {
  maxBytes?: number; timeoutMs?: number; resolve?: typeof resolvePublicHost; signal?: AbortSignal;
  /** Waits for the turn of this website, before every address of the way. */
  turn?: (host: string, signal?: AbortSignal) => Promise<void>;
  /** Asked about every address a redirect leads to: false ends the way there. */
  mayFollow?: (address: string) => boolean;
  /** The name it comes under, when it asks how a bot or a browser is received. */
  userAgent?: string; accept?: string;
};
const PAGES = "text/html,application/xhtml+xml,application/xml;q=0.9,text/plain;q=0.8,*/*;q=0.5";

/** Reads one address and follows its redirects; the guard is asked again at every one. Never throws anything but WebsiteError, except when it is stopped. */
export async function readWebsite(asked: string, { maxBytes = 5 * MB, timeoutMs = TIMEOUT_MS, resolve = resolvePublicHost, signal, turn, mayFollow, userAgent = USER_AGENT, accept = PAGES }: Options = {}): Promise<WebsiteAnswer> {
  const hops: Hop[] = [];
  let url = checked(asked, asked);
  for (;;) {
    signal?.throwIfAborted();
    await turn?.(url.hostname, signal);
    const answer = await visit(url, { maxBytes, timeoutMs, resolve, signal, userAgent, accept });
    const next = answer.status >= 300 && answer.status < 400 && answer.headers.location;
    if (!next) return { asked, hops, address: url.href, ...answer, at: new Date() };
    hops.push({ address: url.href, status: answer.status });
    if (hops.length > REDIRECTS) throw new WebsiteError("redirect_loop", url.href);
    url = checked(URL.parse(next, url)?.href ?? "", url.href);
    if (mayFollow && !mayFollow(url.href)) throw new WebsiteError("robots_refused", url.href);
  }
}

/** The two ports of the web only: any other is somebody's service. */
function checked(address: string, from: string): URL {
  const url = URL.parse(address);
  if (!url || !/^https?:$/.test(url.protocol) || url.username || url.password || !["", "80", "443"].includes(url.port)) throw new WebsiteError("website_address_refused", from);
  url.hash = "";
  return url;
}

async function visit(url: URL, { maxBytes, timeoutMs, resolve, signal, userAgent, accept }: Required<Omit<Options, "signal" | "turn" | "mayFollow">> & { signal?: AbortSignal }) {
  const { promise, resolve: done, reject } = Promise.withResolvers<{ status: number; headers: IncomingHttpHeaders; text: string }>();
  const fail = (code: WebsiteErrorCode) => reject(new WebsiteError(code, url.href));
  const stop = new AbortController();
  const timer = setTimeout(() => fail("website_too_slow"), timeoutMs);
  const stopped = () => reject(signal!.reason);
  signal?.addEventListener("abort", stopped, { once: true });
  const open = async () => {
    const test = testWebsite(url);
    // The socket goes to the address the guard has seen, so a second answer about the name changes nothing.
    const host = test?.hostname ?? (await resolve(url.hostname.replace(/^\[|\]$/g, "")));
    if (stop.signal.aborted) return;
    const secure = !test && url.protocol === "https:";
    const request = (secure ? httpsRequest : httpRequest)({
      host,
      port: test?.port || url.port || (secure ? 443 : 80),
      path: url.pathname + url.search,
      ...(secure && { servername: url.hostname }),
      agent: false,
      signal: stop.signal,
      headers: { host: url.host, "user-agent": userAgent, accept, "accept-encoding": "gzip, br, deflate", ...(test && { "x-forwarded-proto": url.protocol.slice(0, -1) }) },
    });
    request.on("error", (error: NodeJS.ErrnoException) => fail(connectionProblem(error)));
    request.on("response", (response) => {
      const { statusCode: status = 0, headers } = response;
      if (status >= 300 && status < 400 && headers.location) return done({ status, headers, text: "" });
      const body = unpacked(response, headers["content-encoding"]);
      if (!body) return fail("website_unreadable");
      // Unpacking goes on by itself after the request has ended.
      stop.signal.addEventListener("abort", () => body.destroy());
      const chunks: Buffer[] = [];
      let bytes = 0;
      response.on("error", () => fail("website_unreachable"));
      body.on("error", () => fail("website_unreadable"));
      body.on("data", (chunk: Buffer) => ((bytes += chunk.length) > maxBytes ? fail("website_too_large") : chunks.push(chunk)));
      body.on("end", () => {
        try {
          done({ status, headers, text: decoded(Buffer.concat(chunks), headers["content-type"], maxBytes) });
        } catch {
          fail("website_unreadable");
        }
      });
    });
    request.end();
  };
  open().catch((error: unknown) => (error instanceof GuardError ? fail(error.code) : reject(error as Error)));
  try {
    return await promise;
  } finally {
    clearTimeout(timer);
    signal?.removeEventListener("abort", stopped);
    stop.abort();
  }
}

export const connectionProblem = ({ code = "" }: NodeJS.ErrnoException): WebsiteErrorCode =>
  // A refusal is an answer: nothing listens there. Every other broken connection says nothing.
  code === "ECONNREFUSED" ? "connection_refused" : code === "CERT_HAS_EXPIRED" ? "certificate_expired" : /CERT|SELF_SIGNED|UNABLE_TO_(?:GET|VERIFY)|ALTNAME/.test(code) ? "certificate_invalid" : "website_unreachable";

const PACKINGS = new Map([["gzip", createGunzip], ["x-gzip", createGunzip], ["br", createBrotliDecompress], ["deflate", createInflate]]);
function unpacked(response: Readable, encoding = "identity"): Readable | null {
  const open = PACKINGS.get(encoding.trim().toLowerCase());
  return open ? response.pipe(open()) : encoding === "identity" || !encoding ? response : null;
}

/** In the signs the answer names, or its own head does. A sitemap may be a packed file. */
function decoded(body: Buffer, contentType = "", maxOutputLength: number): string {
  const plain = body[0] === 0x1f && body[1] === 0x8b ? gunzipSync(body, { maxOutputLength }) : body;
  const named = /charset\s*=\s*["']?([\w-]+)/i.exec(contentType)?.[1] ?? /(?:charset|encoding)\s*=\s*["']?([\w-]+)/i.exec(plain.subarray(0, 2048).toString("latin1"))?.[1];
  let decoder;
  try {
    decoder = new TextDecoder(named);
  } catch {
    decoder = new TextDecoder();
  }
  // Signs that no page shows: the database refuses the first, and all of them would make the stored answer many times longer.
  return decoder.decode(plain).replace(/[\0-\x08\x0b\x0c\x0e-\x1f]/g, "");
}

/** Where the invented websites of the tests answer. Their names exist nowhere else, so no real website is ever read there. */
function testWebsite(url: URL): URL | null {
  const test = testWebsitesUrl();
  return test && url.hostname.endsWith(".example") ? new URL(test) : null;
}
