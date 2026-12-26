import { getTranslations } from "next-intl/server";
import { analysisNow, isRead, partsOf } from "@/features/answers";
import { AT_LIMIT, LIMIT_RAISED } from "@/platform/runs/steps";
import { bottleneckOf } from "../score";
import { type Conclusion, conclusionText } from "./conclusion";
import { resultNow } from "./site-result";

type Answers = NonNullable<Awaited<ReturnType<typeof analysisNow>>>;

function phaseOf({ works, status, steps, measured }: Answers): Conclusion["phase"] {
  if (!works) return null;
  const codes = status === "waiting" ? steps.flatMap((step) => (step.status === "waiting" && step.errorCode ? [step.errorCode] : [])) : [];
  if (codes.includes(AT_LIMIT)) return "stopped";
  // A raised limit goes on by itself.
  return codes.some((code) => code !== LIMIT_RAISED) ? "waits" : measured.works ? "running" : "reading";
}

function buyingOf(data: Answers): Conclusion["buying"] {
  const value = data.figures.find(({ name }) => name === "answers_recommended")!.searched;
  if (!isRead(data)) return { state: "unread" };
  if (value.state !== "known") return { state: value.state === "few" ? "few" : "unread" };
  const { read, failed, valid } = data.report.chosen!;
  // "In none" is a denial: it takes more than one question and more than one assistant to say it (U.1).
  if (!value.fraction.hits) {
    const asked = partsOf("answers_recommended", data.report.answers, "searched").map(({ one }) => one);
    if ([asked.map(({ questionId }) => questionId), asked.map(({ platform }) => platform)].some((all) => new Set(all).size < 2)) return { state: "few" };
  }
  return { state: "known", ...value.fraction, isPart: read - failed < valid };
}

/** The first thing the overview says, from the same answers as its figures. Nothing before a measurement, nor while the first one runs: the next step says that. */
export async function SiteConclusion({ siteId }: { siteId: string }) {
  const [t, data, { live, uncounted, scored }] = await Promise.all([getTranslations(), analysisNow(siteId), resultNow(siteId)]);
  const phase = data ? phaseOf(data) : live ? "running" : null;
  if ((!data && !scored) || (phase === "running" && !scored)) return null;
  const stops = scored && !uncounted ? bottleneckOf(scored.stages) : { state: "unknown" as const, unread: [] };
  return <p className="max-w-4xl text-2xl font-medium text-balance" data-testid="conclusion">{conclusionText({ phase, buying: data ? buyingOf(data) : { state: "unread" }, stops, sure: scored && !uncounted ? scored.stages.find(({ points }) => points !== null && points < 3)?.stage : undefined }, t)}</p>;
}
