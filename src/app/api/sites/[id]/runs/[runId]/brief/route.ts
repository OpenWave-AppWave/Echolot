import { getFormatter, getLocale, getTranslations } from "next-intl/server";
import { z } from "zod";
import { briefFor } from "@/features/score-report";
import { freshen } from "@/features/score-report/server";
import { contradictions, lastRegister, openDisagreements, registerOf } from "@/features/sites/server";
import { memberOrNull } from "@/platform/auth/session";
import { withoutQueryValues } from "@/platform/db/client";
import { allow } from "@/platform/net/rate-limit";

/** "Agent brief (.md)": what point zero found, for whoever works on the website. */
export async function GET(_request: Request, { params }: { params: Promise<{ id: string; runId: string }> }) {
  const session = await memberOrNull();
  if (!session) return new Response(null, { status: 401 });
  const asked = z.object({ id: z.uuid(), runId: z.uuid() }).safeParse(await params);
  if (!asked.success) return new Response(null, { status: 404 });
  if (!allow(`brief:${session.user.id}`, 30, 10 * 60_000)) return new Response(null, { status: 429 });
  const { id, runId } = asked.data;
  const [t, format, locale] = await Promise.all([getTranslations(), getFormatter(), getLocale()]);
  // A correction by a member is counted in first, as on the report.
  await withoutQueryValues(freshen(id, { registerOf: lastRegister }));
  const brief = await withoutQueryValues(briefFor(id, runId, { registerOf, contradictions, openDisagreements }, { t, format, locale }));
  if (!brief) return new Response(null, { status: 404 });
  const name = `echolot-brief-${brief.host.replace(/[^a-z0-9.-]/gi, "-")}-${brief.day}.md`;
  return new Response(brief.markdown, { headers: { "content-type": "text/markdown; charset=utf-8", "content-disposition": `attachment; filename="${name}"`, "cache-control": "no-store", "x-content-type-options": "nosniff" } });
}
