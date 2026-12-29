import { lastAnswered, reportOf } from "@/features/answers/server";
import type { FiguresOf, Joined, MaterialOf } from "@/features/articles/server";
import { pageTraffic } from "@/features/google/server";
import { articleMaterial } from "@/features/score-report/server";
import { topicStanding } from "@/features/search/server";
import { factsOf } from "@/features/site-audit/server";
import { contradictions, registerOf } from "@/features/sites/server";
import { addDays, dayIn } from "@/lib/days";
import { pageOf } from "@/lib/own-address";
import { siteAddress } from "@/lib/site-address";
import { inspectionOf, indexState } from "@/platform/db/inspections";

// What an article needs of the features it may not import.

export const materialOf: MaterialOf = (siteId, topicId) => articleMaterial(siteId, topicId, { registerOf, contradictions });

/** An older reading does not say how the article does now. A measurement of all questions is made once a month. */
const FRESH_DAYS = { inspection: 7, answers: 45 };
/** A figure is null when nothing was read lately and since the article is there. */
const figuresOf: FiguresOf = async (siteId, { topicId, pageId, url, since, zone }) => {
  const [day, today] = [dayIn(since, zone), dayIn(new Date(), zone)];
  const [inspected, standing, traffic, measured] = await Promise.all([pageId ? inspectionOf(pageId) : null, topicStanding(siteId, topicId), pageTraffic(siteId, url, day, today), lastAnswered(siteId)]);
  const state = inspected && inspected.day >= day && inspected.day >= addDays(today, -FRESH_DAYS.inspection) ? indexState(inspected.verdict) : "unknown";
  const isHere = (address: string | null) => !!address && pageOf(address) === pageOf(url);
  const report = measured && measured.at > since && dayIn(measured.at, zone) >= addDays(today, -FRESH_DAYS.answers) ? await reportOf(siteId, measured.id) : null;
  const asked = report?.answers.filter(({ basis, outcome }) => basis !== "memory" && outcome.standing !== "refused") ?? [];
  return {
    figures: {
      index: state === "unknown" ? null : state,
      firstTen: standing.length ? { hits: standing.filter((one) => one.isFirstTen && isHere(one.url)).length, of: standing.length } : null,
      cited: asked.length ? { hits: asked.filter(({ sources }) => sources.some((one) => one.cited && isHere(one.url))).length, of: asked.length } : null,
      ...traffic,
    },
    // Only when Google shows the article for none of them.
    rival: standing.some((one) => isHere(one.url)) ? null : (standing.find((one) => one.url)?.url ?? null),
  };
};

const checksOf: Joined["checksOf"] = (answer) => {
  const said = factsOf({ answer }, siteAddress(answer.address)?.host ?? "").page;
  return said && {
    isIndexable: !said.directives.some(({ of, asks }) => (of === "robots" || of === "googlebot") && asks.some((ask) => ask === "noindex" || ask === "none")),
    // Without one Google takes the address itself.
    isCanonical: !said.canonical || pageOf(new URL(said.canonical, answer.address).href) === pageOf(answer.address),
    hasData: said.types.some((type) => /(?:Article|BlogPosting)$/.test(type)),
  };
};
export const ARTICLES: Joined = { materialOf, figuresOf, checksOf };
