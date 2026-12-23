import { auth } from "./auth";
import { countFairly } from "./sign-in-guard";

const AUTH = "/api/auth";
const OPEN = new Set(["POST /sign-in/email", "POST /sign-out", "GET /get-session"].map((route) => route.replace(" ", ` ${AUTH}`)));
const MAX_BODY = 64 * 1024;

type Handler = (request: Request) => Promise<Response>;

/** The body, or null once it passes `max`, whatever length the sender declares. */
async function readBody(request: Request, max: number) {
  const chunks: Uint8Array[] = [];
  let size = 0;
  // Leaving the loop early cancels the upload.
  for await (const chunk of request.body ?? []) {
    size += chunk.length;
    if (size > max) return null;
    chunks.push(chunk);
  }
  return Buffer.concat(chunks);
}

/** Unexpected errors: `auth.ts` has the library throw them, as it would print them with every value of a failed query. */
async function quietly(answer: Promise<Response>): Promise<Response> {
  try {
    return await answer;
  } catch (error) {
    console.error(`auth: ${error instanceof Error ? error.name : "error"}`);
    return Response.json({ error: "server_error" }, { status: 500 });
  }
}

/**
 * `/api/auth/*`: only the listed routes, compared with the path as it was sent, so that neither another spelling nor an
 * update of the library opens one more. The library would take a body of any size and type.
 */
export const authRoute =
  (handler: Handler): Handler =>
  async (request) => {
    if (!OPEN.has(`${request.method} ${new URL(request.url).pathname}`)) return new Response("Not Found", { status: 404 });
    if (request.method !== "POST") return quietly(handler(request));
    const body = await readBody(request, MAX_BODY);
    if (!body) return Response.json({ error: "invalid_request" }, { status: 413 });
    if (body.length > 0 && !/^application\/json(;|$)/i.test(request.headers.get("content-type") ?? "")) return Response.json({ error: "invalid_request" }, { status: 415 });
    const headers = new Headers(request.headers);
    headers.delete("content-length");
    return quietly(handler(new Request(request.url, { method: "POST", headers, body: new Uint8Array(body) })));
  };

export const handleAuth = authRoute(countFairly(auth.handler));
