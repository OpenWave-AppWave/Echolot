import { z } from "zod";
import { memberOrNull, signedIn } from "@/platform/auth/session";
import { openStream } from "@/platform/runs/live";

const id = z.coerce.number().int().min(0).max(Number.MAX_SAFE_INTEGER);
const query = z.object({ site: z.uuid().nullable(), after: id.nullable() });

/** Stored events while a page is open: of one site (`?site=`) or of all. */
export async function GET(request: Request) {
  const session = await memberOrNull();
  if (!session) return new Response(null, { status: 401 });
  const { searchParams } = new URL(request.url);
  // The browser's own reconnection sends the header; it is newer than the address.
  const input = query.safeParse({ site: searchParams.get("site"), after: request.headers.get("last-event-id") || searchParams.get("after") });
  if (!input.success) return new Response(null, { status: 400 });
  const stream = await openStream({ by: signedIn(session), siteId: input.data.site, after: input.data.after }, request.signal);
  if (!stream) return new Response(null, { status: 503 });
  return new Response(stream, { headers: { "content-type": "text/event-stream; charset=utf-8", "cache-control": "no-store, no-transform", "x-accel-buffering": "no" } });
}
