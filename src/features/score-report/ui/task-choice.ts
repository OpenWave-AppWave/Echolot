import { getFormatter, getTranslations } from "next-intl/server";
import { z } from "zod";
import { requireMember } from "@/platform/auth/session";
import { withoutQueryValues } from "@/platform/db/client";
import { placeOf } from "../proposals";
import { taskOf } from "../read";
import { guideOf } from "./guide-text";

/** What an open task asks a person to pick, as the page hands it to whoever stores it; null when there is nothing to pick. */
export async function choiceOf(siteId: string, taskId: string) {
  await requireMember();
  if (!z.uuid().safeParse(siteId).success || !z.uuid().safeParse(taskId).success) return null;
  const [t, format, now] = await Promise.all([getTranslations(), getFormatter(), withoutQueryValues(taskOf(siteId, taskId))]);
  if (!now || now.task.goneAt || (now.task.state !== "open" && now.task.state !== "accepted")) return null;
  const { host, timeZone, language } = now.site;
  const { choice } = guideOf(now, { t, format, timeZone, language });
  if (!choice) return null;
  return {
    ...choice,
    values: choice.values.map(({ value, page, factIds }) => ({ value, factIds, page: page && placeOf(page, host) })),
    /** The day of the owner's word, where the website is. */
    today: new Date().toLocaleDateString("en-CA", { timeZone }),
  };
}
