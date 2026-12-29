import { PLATFORMS } from "@/platform/db/answer-kinds";
import type { SourceKind } from "@/platform/db/schema";
import { type FlowRow, mostUrgent } from "@/platform/runs/flow";

type Step = Extract<FlowRow, { kind: "step" }>;
type Source = Extract<FlowRow, { kind: "source" }>;

/** One step for each platform a run asks. */
const ASKS = PLATFORMS.map((platform) => `ask_${platform}`);
/**
 * Where the rows of the flow stand on the map: which connected source or which steps of a run a source of the map is, and
 * which results rest on it. A feature adds the keys of its steps here.
 */
const SOURCES: { id: string; source?: SourceKind; steps: string[]; feeds: string[] }[] = [
  { id: "site", steps: ["test_read", "read_home", "read_pages", "read_facts", "reread_site", "probe_site", "render_pages", "look_site", "visit_cited", "read_content", "measure_pages", "take_pictures", "crawl_site"], feeds: ["fetch", "understanding", "citation"] },
  { id: "google", source: "dataforseo", steps: ["read_market", "read_suggestions", "read_demand", "read_questions", "read_google", "read_position", "read_listing", "read_firms", "read_positions", "read_maps", "read_profile", "read_reviews", "expand_phrases", "read_phrase_demand", "read_group_results"], feeds: ["index", "choice"] },
  { id: "assistants", steps: ["test_ask", ...ASKS, "read_mentions"], feeds: ["choice", "citation"] },
  { id: "gsc", source: "gsc", steps: ["read_search", "read_index"], feeds: ["index"] },
  { id: "bing", source: "bing", steps: ["read_bing"], feeds: ["index"] },
  { id: "ga4", source: "ga4", steps: ["read_analytics"], feeds: ["effect"] },
  { id: "logs", source: "logs", steps: [], feeds: ["fetch"] },
];
const WORK: { id: string; steps: string[] }[] = [
  { id: "collect", steps: ["test_read", "test_ask", "read_home", "read_pages", "read_facts", "read_market", "read_suggestions", "read_demand", "read_questions", "prepare_answers", ...ASKS, "reread_site", "read_mentions", "probe_site", "render_pages", "look_site", "read_google", "read_position", "snapshot_firms", "read_firms", "read_listing", "visit_cited", "read_content", "measure_pages", "take_pictures", "crawl_site", "read_search", "read_analytics", "read_index", "read_bing", "read_positions", "read_maps", "read_profile", "read_reviews", "expand_phrases", "read_phrase_demand", "read_group_results"] },
  { id: "check", steps: ["judge_access", "judge_outside", "judge_content", "judge_positions", "check_places", "check_sources", "read_article", "find_articles", "score_run"] },
  { id: "compare", steps: ["build_register", "sort_questions", "propose_set", "read_answers", "type_sources", "type_hosts", "propose_cards", "find_answers", "join_topics", "read_review_topics", "draft_replies", "collect_own", "group_phrases", "rival_changes", "collect_places", "write_article", "judge_articles"] },
  { id: "count", steps: ["test_count"] },
];
const RESULTS = ["index", "choice", "fetch", "understanding", "citation", "effect"];

/** `row`: the one that says how it stands. `all`: every row it is made of. */
export type MapRow<T extends FlowRow> = { id: string; row: T; all: T[]; stepIds: string[] };
export type FlowMapRows = { sources: (MapRow<Step | Source> & { feeds: string[] })[]; work: MapRow<Step>[]; results: { id: string; restsOn: string[] }[] };

/** The rows of a site on the map. What no feature does yet is not there; a result is there once something feeds it. */
export function mapRows(rows: FlowRow[]): FlowMapRows {
  const place = <T extends FlowRow>(id: string, found: T[]): MapRow<T>[] => {
    const row = mostUrgent(found);
    return row ? [{ id, row, all: found, stepIds: found.filter(({ kind }) => kind === "step").map((step) => step.id) }] : [];
  };
  const steps = rows.filter((row) => row.kind === "step");
  // Runs come newest first: what an older one left behind says nothing once a newer one did the same work.
  // A reading of Google or Bing passes over a source that is not connected: that says nothing was done, so it is no row.
  const stepsWith = (keys: string[]) => steps.filter(({ key, code }) => keys.includes(key) && !(code === "not_connected" && key.startsWith("read_"))).filter(({ key, runId, ended }, _, found) => !ended || runId === found.find((one) => one.key === key)!.runId);
  const sources = SOURCES.flatMap(({ id, source, steps: keys, feeds }) =>
    place<Step | Source>(id, [...rows.filter((row) => row.kind === "source").filter((row) => row.source === source), ...stepsWith(keys)]).map((placed) => ({ ...placed, feeds })),
  );
  return {
    sources,
    work: WORK.flatMap(({ id, steps: keys }) => place(id, stepsWith(keys))),
    results: RESULTS.map((id) => ({ id, restsOn: sources.filter(({ feeds }) => feeds.includes(id)).map((source) => source.id) })).filter(({ restsOn }) => restsOn.length > 0),
  };
}
