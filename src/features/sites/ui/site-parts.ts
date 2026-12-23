import { getFormatter, getTranslations } from "next-intl/server";
import { notFound } from "next/navigation";
import { cache } from "react";
import { z } from "zod";
import { requireMember } from "@/platform/auth/session";
import { withoutQueryValues } from "@/platform/db/client";
import { lastEventId, siteFlows } from "@/platform/runs/flow-data";
import type { Words } from "./flow-text";

/** What every part of a site's page starts from, read once per request; a site that is gone ends in "not found". */
export const sitePage = cache(async (id: string) => {
  const { user } = await requireMember();
  if (!z.uuid().safeParse(id).success) notFound();
  // Before the flow: an event stored in between is told again rather than missed.
  const after = await withoutQueryValues(lastEventId());
  const now = new Date();
  const [[flow], t, format] = await Promise.all([withoutQueryValues(siteFlows([id], now)), getTranslations(), getFormatter()]);
  if (!flow) notFound();
  const words: Words = { t, format, now, timeZone: flow.site.timeZone };
  return { ...flow, words, user, after };
});
