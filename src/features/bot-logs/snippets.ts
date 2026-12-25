import { NAMED } from "./bots";

// Code that a person puts into the app of the measured website. It runs there, not here, so it is plain and complete: it asks
// for no package, sends only visits of bots, waits for nothing and lets no error out. A test runs both against the real address.

export const TOKEN_NAME = "ECHOLOT_LOG_TOKEN";

/** `typed`: for TypeScript. */
function common(url: string, typed: boolean) {
  const as = (type: string) => (typed ? `: ${type}` : "");
  return `const ECHOLOT = ${JSON.stringify(url)};
const BOTS = /${NAMED.source}/;
const MOST_WAITING = 5000;
// So that a request stays far below what the address takes, also with the longest lines.
const MOST_AT_ONCE = 500;
// Set it to true only when Cloudflare stands in front of this website: else any visitor can write that header.
const BEHIND_CLOUDFLARE = false;
const waiting${as("string[]")} = [];

// An address without its query; only utm_source stays.
const withoutQuery = (address${as("string")}) => address.split("?")[0] + (/[?&]utm_source=[\\w.-]+/.exec(address)?.[0].replace("&", "?") ?? "");
const lineOf = (...parts${as("unknown[]")}) => ["b1", ...parts].map((part) => String(part || "-").replace(/[\\t\\r\\n]/g, " ").slice(0, 1000)).join("\\t");

// Without lines it only says that this app works.
async function send()${as("Promise<void>")} {
  const lines = waiting.splice(0, MOST_AT_ONCE);
  let isTaken = false;
  try {
    const answer = await fetch(ECHOLOT, {
      method: "POST",
      headers: { authorization: \`Bearer \${process.env.${TOKEN_NAME}}\`, "content-type": "text/plain" },
      body: lines.join("\\n"),
      signal: AbortSignal.timeout(10_000),
    });
    // What was refused for good is not sent again.
    isTaken = answer.status < 500 && answer.status !== 429;
  } catch {}
  if (!isTaken) waiting.unshift(...lines.slice(0, Math.max(0, MOST_WAITING - waiting.length)));
  else if (waiting.length) await send();
}`;
}

/** proxy.ts of Next.js 16. It does not see the answer of the server, so its lines have no status. */
export const nextSnippet = (url: string) => `// Tells Echolot which bots visit this website. A visit of a person is never sent.
// The token stands in the environment variable ${TOKEN_NAME}.
import type { NextFetchEvent, NextRequest } from "next/server";

${common(url, true)}

const SIGN_OF_LIFE_MS = 10 * 60_000;
let sentAt = 0;
let sending: Promise<void> | undefined;

// If you have a proxy.ts already, keep it and call this first in it. Keep requests with a body out of its matcher, as below:
// Next.js holds the body of such a request in memory and cuts it at 10 MB.
export function reportVisit(request: NextRequest, event: NextFetchEvent) {
  try {
    if (!process.env.${TOKEN_NAME}) return;
    const { headers, method, url } = request;
    const agent = headers.get("user-agent") ?? "";
    if (BOTS.test(agent) && waiting.length < MOST_WAITING) {
      const { pathname, search } = new URL(url);
      const host = headers.get("x-forwarded-host") ?? headers.get("host");
      // The last addresses are the ones that a proxy added.
      const from = [BEHIND_CLOUDFLARE ? headers.get("cf-connecting-ip") : null, headers.get("x-forwarded-for")].filter(Boolean).join(", ").slice(-1000);
      waiting.push(lineOf(new Date().toISOString(), host, "", from, method, withoutQuery(pathname + search), "", "", "", agent));
    } else if (Date.now() - sentAt < SIGN_OF_LIFE_MS) return;
    sentAt = Date.now();
    // Visits of one second go together. The page does not wait for it.
    sending ??= new Promise<void>((done) => setTimeout(done, 1000)).then(() => {
      sending = undefined;
      return send();
    });
    event.waitUntil(sending);
  } catch {}
}

export function proxy(request: NextRequest, event: NextFetchEvent) {
  reportVisit(request, event);
}

// Without requests that carry a body: a proxy would cut an upload over 10 MB.
export const config = {
  matcher: [{ source: "/((?!_next/).*)", missing: [{ type: "header", key: "content-length" }, { type: "header", key: "transfer-encoding" }] }],
};
`;

/** For anything that has a server of node:http, also under Express or Fastify. */
export const nodeSnippet = (url: string) => `// echolot-logs.mjs: tells Echolot which bots visit this website. A visit of a person is never sent.
// The token stands in the environment variable ${TOKEN_NAME}.
//
//   import { reportBots } from "./echolot-logs.mjs";
//   reportBots(server); // the server of node:http, in Express what app.listen() gives back

${common(url, false)}

export function reportBots(server) {
  if (!process.env.${TOKEN_NAME}) return;
  server.prependListener("request", (request, response) => {
    try {
      const { headers, method, socket, url } = request;
      const agent = headers["user-agent"] ?? "";
      if (!BOTS.test(agent) || waiting.length >= MOST_WAITING) return;
      const [at, ip] = [new Date().toISOString(), socket.remoteAddress];
      const host = headers["x-forwarded-host"] ?? headers.host;
      // The last addresses are the ones that a proxy added.
      const from = [BEHIND_CLOUDFLARE ? headers["cf-connecting-ip"] : null, headers["x-forwarded-for"]].filter(Boolean).join(", ").slice(-1000);
      // 499: the bot hung up before the answer.
      response.once("close", () => waiting.push(lineOf(at, host, ip, from, method, withoutQuery(url), response.headersSent ? response.statusCode : 499, "", "", agent)));
    } catch {}
  });
  void send();
  setInterval(send, 60_000).unref();
}
`;
