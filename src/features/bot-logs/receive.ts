import { withoutQueryValues } from "@/platform/db/client";
import { allow, secondsLeft } from "@/platform/net/rate-limit";
import { readBody } from "@/platform/net/read-body";
import { type LogState, sourceOf, takeBatch } from "./ingest";

const MAX_BODY = 5 * 1024 * 1024;
/** Batches under way, of one site and of all together: each may unpack to 50 MB, and there is one process. */
const AT_ONCE = { site: 2, all: 4 };
const underWay = new Map<string, number>();

const answer = (status: number, retryAfter?: number) => new Response(null, { status, headers: { "cache-control": "no-store", ...(retryAfter && { "retry-after": `${retryAfter}` }) } });
const STATUS = { taken: 204, ended: 401, too_large: 413, unreadable: 400 } as const;

/** An age and not a time, so that a wrong clock of the server changes nothing. */
function logOf(headers: Headers, now: Date): LogState | undefined {
  const [backlog, age] = ["x-log-backlog", "x-log-age"].map((name) => (/^\d{1,15}$/.test(headers.get(name) ?? "") ? Number(headers.get(name)) : null));
  // Older than any log: not to be believed.
  return backlog === null ? undefined : { backlogBytes: backlog, writtenAt: age !== null && age < 1e10 ? new Date(now.getTime() - age * 1000) : null };
}

/** Lines that the server or the app of a website sends, with the token of the site instead of a session. It answers with a status only: what went wrong, and nothing of what was sent. */
export async function receiveLogs(request: Request) {
  const sender = await withoutQueryValues(sourceOf(request.headers.get("authorization")));
  if (!sender) return answer(401);
  const { siteId } = sender;
  // Per site, which has one token: a new one is no way around the limit.
  const key = `logs-ingest:${siteId}` as const;
  if (!allow(key, 600, 60_000)) return answer(429, secondsLeft(key));
  const count = underWay.get(siteId) ?? 0;
  if (count >= AT_ONCE.site || [...underWay.values()].reduce((sum, one) => sum + one, 0) >= AT_ONCE.all) return answer(429, 5);
  underWay.set(siteId, count + 1);
  try {
    const body = await readBody(request, MAX_BODY);
    if (!body) return answer(413);
    const now = new Date();
    const taken = await withoutQueryValues(takeBatch(sender, body, now, logOf(request.headers, now)));
    // The worker reads the lists within seconds of its first start.
    return taken === "no_lists" ? answer(503, 10) : answer(STATUS[taken]);
  } finally {
    const left = underWay.get(siteId)! - 1;
    if (left) underWay.set(siteId, left);
    else underWay.delete(siteId);
  }
}
