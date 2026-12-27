import { getTranslations } from "next-intl/server";
import { analysisNow, isRead, isTooFew } from "@/features/answers";
import { withoutQueryValues } from "@/platform/db/client";
import { AT_LIMIT, LIMIT_RAISED } from "@/platform/runs/steps";
import { Conclusion } from "@/platform/shell/calm";
import { isRepeating } from "../read";
import { type Conclusion as Said, saidText } from "./conclusion";
import { resultNow } from "./site-result";

type Answers = NonNullable<Awaited<ReturnType<typeof analysisNow>>>;

function phaseOf({ works, status, steps, measured }: Answers): Said["phase"] {
  if (!works) return null;
  const codes = status === "waiting" ? steps.flatMap((step) => (step.status === "waiting" && step.errorCode ? [step.errorCode] : [])) : [];
  if (codes.includes(AT_LIMIT)) return "stopped";
  // A raised limit goes on by itself.
  return codes.some((code) => code !== LIMIT_RAISED) ? "waits" : measured.works ? "running" : "reading";
}

/** What may be said of the recommendations. The report asks this too, so that both pages say the same. */
export function buyingOf(data: Pick<Answers, "figures" | "report">): Said["buying"] {
  const value = data.figures.find(({ name }) => name === "answers_recommended")!.searched;
  if (!isRead(data)) return { state: "unread" };
  if (value.state !== "known") return { state: value.state === "few" ? "few" : "unread" };
  const { read, failed, valid } = data.report.chosen!;
  // "In none" is a denial: it takes more than one question and more than one assistant to say it (U.1).
  if (isTooFew(data, "answers_recommended")) return { state: "few" };
  return { state: "known", ...value.fraction, isPart: read - failed < valid };
}

/** The one sentence the overview begins with, from the same answers as its figures. Nothing before a measurement, nor while the first one runs: the next step says that. */
export async function SiteConclusion({ siteId }: { siteId: string }) {
  const [t, data, { live, scored }, isAgain] = await Promise.all([getTranslations(), analysisNow(siteId), resultNow(siteId), withoutQueryValues(isRepeating(siteId))]);
  const phase = (data ? phaseOf(data) : live ? "running" : null) ?? (isAgain ? "repeating" : null);
  if ((!data && !scored) || (phase === "running" && !scored)) return null;
  return <Conclusion>{saidText({ phase, buying: data ? buyingOf(data) : { state: "unread" } }, t)}</Conclusion>;
}
