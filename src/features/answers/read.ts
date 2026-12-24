import { z } from "zod";
import { storable } from "@/lib/storable";
import type { LocalBusiness } from "@/platform/db/answer-kinds";
import { type Answer, readSerp } from "@/platform/providers/dataforseo";

// What each platform's answer holds, in one form. Everything in it is a stranger's text.

type Source = { url: string; host: string; title: string | null; cited: boolean };
export type Read = {
  /** `none`: the search engine shows no answer. `unknown`: it announced one and did not give it. `unreadable`: in a form nobody knows. */
  shown: "answer" | "none" | "unknown" | "unreadable";
  text: string;
  model: string | null;
  sources: Source[];
  queries: string[];
  businesses: LocalBusiness[];
  /** The assistant says itself that it searched the web. */
  searched: boolean;
  /** The text ended at the length limit. */
  full: boolean;
};

export const LONGEST_OUTPUT = 4096;

// Signs that the database refuses are left out: one of them would stop the whole run.
const words = z.string().transform((value) => storable("", value) as string);
const text = words.nullish().catch(null);
const LINK = z.looseObject({ url: text, direct_url: text, title: text });
const links = z.array(LINK).nullish().catch(null);
const queries = z.array(words).nullish().catch(null);
type Links = z.infer<typeof links>;

/** Two places of one page are one source. */
const key = ({ href, hash }: URL) => href.slice(0, href.length - hash.length);
/** Only addresses of the web, each once: a cited one wins over one that was only found. */
export function sourcesOf(cited: Links, found: Links = []): Source[] {
  const sources = new Map<string, Source>();
  for (const [list, isCited] of [[cited, true], [found, false]] as const)
    for (const { url, direct_url: direct, title } of list ?? []) {
      const parsed = URL.parse(direct || url || "");
      if (!parsed || !/^https?:$/.test(parsed.protocol) || parsed.hostname.length > 253 || sources.has(key(parsed))) continue;
      sources.set(key(parsed), { url: parsed.href, host: parsed.hostname.replace(/^www\./, ""), title: title?.trim() || null, cited: isCited });
    }
  return [...sources.values()];
}

const NOTHING: Omit<Read, "shown"> = { text: "", model: null, sources: [], queries: [], businesses: [], searched: false, full: false };

const APP = z.looseObject({
  model: text,
  markdown: text,
  sources: links,
  search_results: links,
  fan_out_queries: queries,
  items: z.array(z.looseObject({ type: z.string(), markdown: text, sources: links, items: z.array(z.looseObject({ title: text, url: text, rating: z.looseObject({ value: z.number().nullish(), votes_count: z.number().nullish() }).nullish().catch(null) })).nullish().catch(null) })).nullish(),
});
/** What the app of ChatGPT or Gemini shows. */
export function readApp(answer: Answer): Read {
  if (answer.state === "empty") return { shown: "answer", ...NOTHING };
  const result = APP.safeParse(answer.result[0]).data;
  if (!result) return { shown: "unreadable", ...NOTHING };
  const items = result.items ?? [];
  const found = result.search_results ?? [];
  const asked = result.fan_out_queries ?? [];
  const businesses = items.filter(({ type }) => type === "chat_gpt_local_businesses").flatMap(({ items: rows }) => rows ?? []).flatMap(({ title, url, rating }) => (title ? [{ title, url: url ?? null, rating: rating?.value ?? null, votes: rating?.votes_count ?? null }] : []));
  return {
    ...NOTHING,
    shown: "answer",
    text: (result.markdown || items.flatMap(({ markdown }) => markdown || []).join("\n\n")).trim(),
    model: result.model ?? null,
    sources: sourcesOf([...(result.sources ?? []), ...items.flatMap(({ sources }) => sources ?? [])], found),
    queries: asked,
    businesses,
    searched: found.length > 0 || asked.length > 0 || businesses.length > 0,
  };
}

const MODEL = z.looseObject({
  model_name: text,
  output_tokens: z.number().nullish(),
  web_search: z.boolean().nullish(),
  fan_out_queries: queries,
  search_results: links,
  items: z.array(z.looseObject({ type: z.string(), sections: z.array(z.looseObject({ type: z.string().nullish(), text, annotations: links })).nullish() })).nullish(),
});
/** What a model answers when it is asked directly. Its reasoning is not a part of the answer. */
export function readModel(answer: Answer): Read {
  if (answer.state === "empty") return { shown: "answer", ...NOTHING };
  const result = MODEL.safeParse(answer.result[0]).data;
  if (!result) return { shown: "unreadable", ...NOTHING };
  const found = result.search_results ?? [];
  const asked = result.fan_out_queries ?? [];
  const sections = (result.items ?? []).filter(({ type }) => type === "message").flatMap(({ sections }) => sections ?? []);
  return {
    ...NOTHING,
    shown: "answer",
    text: sections.flatMap(({ text }) => text || []).join("").trim(),
    model: result.model_name ?? null,
    sources: sourcesOf(sections.flatMap(({ annotations }) => annotations ?? []), found),
    queries: asked,
    searched: result.web_search === true || found.length > 0 || asked.length > 0,
    full: (result.output_tokens ?? 0) >= LONGEST_OUTPUT,
  };
}

/** The AI Overview above the results of Google. */
export function readOverview(answer: Answer<"google_results">): Read {
  const page = readSerp(answer);
  const block = page.ai_overview;
  // A page with nothing on it at all did not load: it does not say that Google shows no answer.
  if (block.state === "none" && Object.values(page).every(({ state }) => state !== "present")) return { ...NOTHING, shown: "answer" };
  if (block.state !== "present") return { ...NOTHING, shown: block.state };
  return { ...NOTHING, shown: "answer", text: block.items.flatMap(({ markdown }) => markdown || []).join("\n\n").trim(), sources: sourcesOf(block.items.flatMap(references)), searched: true };
}

const PART = z.looseObject({ references: links });
const PARTS = z.looseObject({ references: links, items: z.array(PART.extend({ components: z.array(PART).nullish().catch(null) })).nullish().catch(null) });
/** The pages the whole block names, then those of its parts, which the first list may leave out. */
function references(block: unknown) {
  const { references: whole, items } = PARTS.safeParse(block).data ?? {};
  return [...(whole ?? []), ...(items ?? []).flatMap((part) => [...(part.references ?? []), ...(part.components ?? []).flatMap((one) => one.references ?? [])])];
}

const AI_MODE = z.looseObject({ items: z.array(z.looseObject({ type: z.string(), markdown: text })).nullish() });
/** A page that is an answer itself. An empty one says nothing about the question: AI Mode comes back empty where it does not work. */
export function readAiMode(answer: Answer): Read {
  if (answer.state === "empty") return { shown: "answer", ...NOTHING };
  const result = AI_MODE.safeParse(answer.result[0]).data;
  if (!result) return { ...NOTHING, shown: "unreadable" };
  const items = (result.items ?? []).filter(({ type }) => type === "ai_overview");
  return { ...NOTHING, shown: "answer", text: items.flatMap(({ markdown }) => markdown || []).join("\n\n").trim(), sources: sourcesOf(items.flatMap(references)), searched: true };
}
