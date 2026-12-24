import { z } from "zod";
import { pictureOf } from "@/features/site-audit";
import { memberOrNull } from "@/platform/auth/session";
import { withoutQueryValues } from "@/platform/db/client";
import { allow } from "@/platform/net/rate-limit";

/** A stored picture of a page of the site. */
export async function GET(_request: Request, { params }: { params: Promise<{ id: string; probeId: string }> }) {
  const session = await memberOrNull();
  if (!session) return new Response(null, { status: 401 });
  const asked = z.object({ id: z.uuid(), probeId: z.uuid() }).safeParse(await params);
  if (!asked.success) return new Response(null, { status: 404 });
  if (!allow(`audit-picture:${session.user.id}`, 300, 10 * 60_000)) return new Response(null, { status: 429 });
  const picture = await withoutQueryValues(pictureOf(asked.data.id, asked.data.probeId));
  if (!picture) return new Response(null, { status: 404 });
  // The bytes came from outside: they may be shown as this kind of picture and as nothing else.
  return new Response(new Uint8Array(picture.bytes), { headers: { "content-type": picture.type, "x-content-type-options": "nosniff", "content-security-policy": "default-src 'none'; sandbox", "cache-control": "private, max-age=86400" } });
}
