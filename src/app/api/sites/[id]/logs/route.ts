import { revalidatePath } from "next/cache";
import { z } from "zod";
import { MOST_LINES, storeLines } from "@/features/bot-logs";
import { memberOrNull } from "@/platform/auth/session";
import { withoutQueryValues } from "@/platform/db/client";
import { allow, secondsLeft } from "@/platform/net/rate-limit";
import { readBody } from "@/platform/net/read-body";

const MAX_BODY = 1024 * 1024;
const part = z.object({ days: z.array(z.iso.date()).max(1000), until: z.iso.datetime().transform((text) => new Date(text)), lines: z.array(z.string()).max(MOST_LINES) });

/** One part of a log that a member gave to the browser: lines of bots only. No answer repeats anything of it. */
export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const session = await memberOrNull();
  if (!session) return new Response(null, { status: 401 });
  if (request.headers.get("origin") !== new URL(process.env.BETTER_AUTH_URL!).origin) return new Response(null, { status: 403 });
  const id = z.uuid().safeParse((await params).id);
  if (!id.success) return new Response(null, { status: 404 });
  const key = `logs-upload:${session.user.id}` as const;
  if (!allow(key, 600, 60_000)) return new Response(null, { status: 429, headers: { "retry-after": `${secondsLeft(key)}` } });
  const body = await readBody(request, MAX_BODY);
  if (!body) return new Response(null, { status: 413 });
  let json: unknown;
  try {
    json = JSON.parse(body.toString("utf8"));
  } catch {}
  const given = part.safeParse(json);
  if (!given.success) return new Response(null, { status: 400 });
  const stored = await withoutQueryValues(storeLines(id.data, given.data, "upload"));
  if (!stored) return new Response(null, { status: 404 });
  // The worker reads the lists within seconds of its first start.
  if (stored === "no_lists") return new Response(null, { status: 503, headers: { "retry-after": "10" } });
  revalidatePath(`/sites/${id.data}`, "layout");
  return Response.json(stored);
}
