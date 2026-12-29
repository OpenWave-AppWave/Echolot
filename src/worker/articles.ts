import { lastAnswered, reportOf } from "@/features/answers/server";
import type { FiguresOf, Joined, MaterialOf } from "@/features/articles/server";
import { pageTraffic } from "@/features/google/server";
import { articleMaterial } from "@/features/score-report/server";
import { topicStanding } from "@/features/search/server";
import { factsOf } from "@/features/site-audit/server";
import { contradictions, registerOf } from "@/features/sites/server";
import { dayIn } from "@/lib/days";
import { pageOf } from "@/lib/own-address";
import { siteAddress } from "@/lib/site-address";
import { inspectionOf, indexState } from "@/platform/db/inspections";

// What an article needs of the features it may not import.

export const materialOf: MaterialOf = (siteId, topicId) => articleMaterial(siteId, topicId, { registerOf, contradictions });

/** A figure is null when nothing was read since the article is there. */
const figuresOf: FiguresOf = async (siteId, { topicId, pageId, url, since, zone }) => {
  const day = dayIn(since, zone);
  const [inspected, standing, traffic, measured] = await Promise.all([pageId ? inspectionOf(pageId) : null, topicStanding(siteId, topicId), pageTraffic(siteId, url, day), lastAnswered(siteId)]);
  const state = inspected && inspected.day >= day ? indexState(inspected.verdict) : "unknown";
  const isHere = (address: string | null) => !!address && pageOf(address) === pageOf(url);
  const report = measured && measured.at > since ? await reportOf(siteId, measured.id) : null;
  const asked = report?.answers.filter(({ basis, outcome }) => basis !== "memory" && outcome.standing !== "refused") ?? [];
  return {
    figures: {
      index: state === "unknown" ? null : state,
      firstTen: standing.length ? { hits: standing.filter((one) => one.isFirstTen && isHere(one.url)).length, of: standing.length } : null,
      cited: asked.length ? { hits: asked.filter(({ sources }) => sources.some((one) => one.cited && isHere(one.url))).length, of: asked.length } : null,
      ...traffic,
    },
    rival: standing.find((one) => one.url && !isHere(one.url))?.url ?? null,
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
