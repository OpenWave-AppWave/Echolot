import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";
import { crc32, deflateSync, gzipSync } from "node:zlib";
import { answerAs, editPage, FILES, linksAt, pagesAt, readAs, siteAt, siteNamed, siteOffering, visitAs } from "../websites/websites.ts";

// A fake DataForSEO with invented data. It runs inside a test, or in the service of compose.dev.yaml, so it uses
// nothing but Node.js. Its answers have the shapes of the documentation read on 2026-12-23.

export const FAKE_LOGIN = { login: "tests@example.com", password: "invented-password-1" };

/** How it misbehaves. Set with `POST /control`; `once` gives it to the next request that is not free only. */
export type Behaviour = {
  /** Orders stay in the queue. */
  hold?: boolean;
  /** A status for the whole request (`top`) or for each task, and what it charged. */
  code?: { status: number; at: "top" | "task"; cost?: number };
  /** Fields of the result that come back changed, or left out when undefined is written as null. */
  result?: Record<string, unknown>;
  /** The connection breaks after the request was taken, or it never answers. */
  breaks?: "after" | "silent";
  /** The body as it is, or packed, instead of JSON. */
  raw?: { status: number; text: string } | { zerosMb: number };
  redirect?: string;
  slowMs?: number;
  /** The same for the free questions: the balance and the lists of tasks. */
  slowFreeMs?: number;
  once?: boolean;
  /** Only requests with this in their path. */
  of?: string;
  /** The list of tasks does not show tags, or nothing at all. */
  list?: "no_tags" | "empty" | "fails";
};
type Task = { id: string; tag?: string; endpoint: string; data: Record<string, unknown>; cost: number; at: number; collected: boolean };

/** The names of the client's list; a test checks that each has a fixture. */
const PATHS: Record<string, string> = {
  "serp/google/organic": "google_results",
  "serp/google/maps": "google_maps",
  "serp/google/locations": "google_places",
  "serp/bing/organic": "bing_results",
  // The longer one first: a path belongs to the first that it starts with.
  "ai_optimization/chat_gpt/llm_scraper/locations": "chatgpt_places",
  "ai_optimization/chat_gpt/llm_scraper/languages": "chatgpt_languages",
  "ai_optimization/chat_gpt/llm_scraper": "chatgpt_answer",
  "ai_optimization/chat_gpt/llm_responses/models": "chatgpt_models",
  "ai_optimization/chat_gpt/llm_responses": "chatgpt_model",
  "ai_optimization/gemini/llm_scraper/locations": "gemini_places",
  "ai_optimization/gemini/llm_scraper/languages": "gemini_languages",
  "ai_optimization/gemini/llm_scraper": "gemini_answer",
  "ai_optimization/gemini/llm_responses/models": "gemini_models",
  "ai_optimization/gemini/llm_responses": "gemini_model",
  "ai_optimization/claude/llm_responses/models": "claude_models",
  "ai_optimization/claude/llm_responses": "claude_model",
  "ai_optimization/perplexity/llm_responses/models": "perplexity_models",
  "ai_optimization/perplexity/llm_responses": "perplexity_model",
  "serp/google/ai_mode/languages": "ai_mode_languages",
  "serp/google/ai_mode": "google_ai_mode",
  "ai_optimization/llm_mentions/search_mentions": "mentions",
  "ai_optimization/llm_mentions/locations_and_languages": "mentions_places",
  "ai_optimization/llm_mentions/multi_target_metrics": "mentions_compared",
  "ai_optimization/llm_mentions/top_mentioned_domains": "mentions_domains",
  "dataforseo_labs/google/ranked_keywords": "site_phrases",
  "on_page/instant_pages": "page_visit",
  "on_page/content_parsing": "page_text",
  "on_page/lighthouse": "lighthouse",
  "on_page/page_screenshot": "page_picture",
  "on_page/pages": "crawl_pages",
  "on_page/links": "crawl_links",
  // Its orders and its summary have no name of their own in the path.
  "on_page/": "site_crawl",
  "domain_analytics/technologies/domain_technologies": "domain_technologies",
  "domain_analytics/whois/overview": "domain_age",
  "business_data/business_listings/search": "listings",
  "business_data/google/my_business_info": "my_business_info",
  "business_data/google/reviews": "google_reviews",
  "business_data/google/my_business_updates": "business_updates",
  "dataforseo_labs/google/competitors_domain": "site_competitors",
  "dataforseo_labs/google/domain_rank_overview": "site_rank",
  "dataforseo_labs/google/relevant_pages": "site_pages",
  "dataforseo_labs/google/historical_bulk_traffic_estimation": "sites_traffic",
  "dataforseo_labs/google/domain_intersection": "phrase_gap",
  "backlinks/summary": "links_summary",
  "backlinks/referring_domains": "links_domains",
  "backlinks/anchors": "links_anchors",
  "backlinks/backlinks": "links_broken",
  "backlinks/bulk_ranks": "links_ranks",
  "backlinks/bulk_spam_score": "links_spam",
  "backlinks/domain_intersection": "links_places",
  "serp/google/ads_search": "ads",
  "serp/google/news": "google_news",
  "content_analysis/summary": "brand_mentions",
  "content_analysis/search": "brand_pages",
  "content_analysis/phrase_trends": "brand_trend",
  "serp/youtube/organic": "video_results",
  "dataforseo_labs/google/keyword_overview": "phrase_overview",
  "dataforseo_labs/google/keyword_ideas": "phrase_ideas",
  "dataforseo_labs/google/related_keywords": "phrase_related",
  "dataforseo_labs/google/keyword_suggestions": "phrase_matches",
  "serp/google/autocomplete": "phrase_suggestions",
  "keywords_data/dataforseo_trends/explore": "phrase_trend",
  "ai_optimization/ai_keyword_data/keywords_search_volume": "ai_volume",
  "ai_optimization/ai_keyword_data/locations_and_languages": "ai_volume_places",
};
const fixture = (name: string) => JSON.parse(readFileSync(new URL(`./fixtures/${name}.json`, import.meta.url), "utf8")) as { cost: number; result: Record<string, unknown>[] };

/** A grey page with darker lines where text would stand, so that a picture shows on the screen. */
const PICTURE = picture(390, 844);
function picture(width: number, height: number): Buffer {
  const chunk = (type: string, data: Buffer) => {
    const body = Buffer.concat([Buffer.from(type), data]);
    const [length, sum] = [Buffer.alloc(4), Buffer.alloc(4)];
    length.writeUInt32BE(data.length);
    sum.writeUInt32BE(crc32(body));
    return Buffer.concat([length, body, sum]);
  };
  const head = Buffer.alloc(13);
  head.writeUInt32BE(width);
  head.writeUInt32BE(height, 4);
  head[8] = 8; // bits of one grey value
  const rows = Array.from({ length: height }, (_, y) => Buffer.from([0, ...Array.from({ length: width }, (_, x) => (y % 40 < 12 && x > 24 && x < width - 24 - (y % 7) * 20 ? 140 : 232))]));
  return Buffer.concat([Buffer.from("89504e470d0a1a0a", "hex"), chunk("IHDR", head), chunk("IDAT", deflateSync(Buffer.concat(rows))), chunk("IEND", Buffer.alloc(0))]);
}

const stamp = (at: number) => `${new Date(at).toISOString().slice(0, 19).replace("T", " ")} +00:00`;
/** The provider reads `%xx` as a sign and `+` as a space. */
const decoded = (text: string) => {
  try {
    return decodeURIComponent(text.replaceAll("+", " "));
  } catch {
    return text;
  }
};
const body = async (request: IncomingMessage) => {
  const chunks: Buffer[] = [];
  for await (const chunk of request) chunks.push(chunk as Buffer);
  return Buffer.concat(chunks).toString("utf8");
};

type Handler = (request: IncomingMessage, response: ServerResponse, text: string) => Promise<void>;

/** `others`: fakes of other providers that share the port, by the start of their paths. */
export async function startFake(port = 0, host = "127.0.0.1", others: Record<string, Handler> = {}) {
  let behaviour: Behaviour = {};
  let balance = 32.95;
  let tasks: Task[] = [];
  let log: { path: string; tags: string[] }[] = [];
  let open = 0;
  let mostOpen = 0;
  const reset = () => {
    behaviour = {};
    balance = 32.95;
    tasks = [];
    log = [];
    mostOpen = 0;
    editPage();
    FILES.clear();
  };

  function resultOf(name: string, data: Record<string, unknown>, changed: Record<string, unknown> = {}) {
    const { result } = fixture(name);
    const [first] = result;
    if ("datetime" in first) first.datetime = stamp(Date.now());
    if ("location_code" in first && !("location_name" in first)) Object.assign(first, { location_code: data.location_code, language_code: data.language_code });
    if ("keyword" in first) first.keyword = decoded(String(data.keyword));
    if (name === "site_phrases" || name === "site_competitors") first.target = data.target;
    if (name === "page_visit") (first.items as Record<string, unknown>[])[0] = { ...(first.items as Record<string, unknown>[])[0], url: data.url, fetch_time: stamp(Date.now()), ...visitAs(String(data.url), data.enable_javascript === true, String(data.custom_user_agent ?? "")) };
    const items = first.items as Record<string, unknown>[];
    if (["phrase_overview", "ai_volume", "phrase_trend"].includes(name)) {
      const phrases = data.keywords as string[];
      // A phrase of five words or more is one the provider has no data for.
      if (name !== "phrase_trend") first.items = phrases.filter((one) => one.split(" ").length < 5).map((keyword) => ({ ...items[0], keyword }));
      else {
        Object.assign(first, { keywords: phrases, location_code: data.location_code });
        for (const part of items[0].data as { values: number[] }[]) part.values = phrases.map((_, i) => 100 - 10 * i);
      }
      if (name !== "phrase_trend") first.items_count = (first.items as unknown[]).length;
    }
    if (name === "page_text") {
      const read = readAs(String(data.url), data.enable_javascript === true);
      Object.assign(items[0], { fetch_time: stamp(Date.now()), ...(read && { status_code: read.status, page_as_markdown: read.text, page_content: null }) });
    }
    // The walk through a website sees what the website has: its pages, its links, and what they lead to.
    const walked = name === "site_crawl" ? String(data.target) : name.startsWith("crawl_") ? String(tasks.find(({ id }) => id === data.id)?.data.target) : null;
    if (walked) {
      const there = pagesAt(walked);
      Object.assign(first.crawl_status as object, { pages_crawled: there.length });
      if (name === "site_crawl") Object.assign(first.domain_info as object, { name: walked, total_pages: there.length });
      const links = linksAt(walked);
      if (name === "crawl_pages") first.items = there.map(({ url, title }) => ({ ...items[0], url, meta: { title, canonical: null }, checks: { is_orphan_page: new URL(url).pathname !== "/" && !links.some(({ to }) => to === url) } }));
      if (name === "crawl_links") first.items = links.map(({ from, to, text, status }) => ({ ...items[0], link_from: from, link_to: to, text, page_to_status_code: status, is_broken: status !== 200 }));
      if (name !== "site_crawl") Object.assign(first, { items_count: (first.items as unknown[]).length, total_items_count: (first.items as unknown[]).length });
    }
    // Any other number is a firm that leads the map; it has no phone of ours and no services.
    if (name === "my_business_info" && data.keyword !== "cid:1000000000000000001" && data.keyword !== "place_id:invented-place-1") {
      const place = String(data.keyword).split(":")[1];
      const last = Number(place.at(-1)) || 0;
      Object.assign(items[0], { title: `Serwis numer ${last}`, cid: place, place_id: `other-${place}`, phone: `+4812000000${last}`, url: `https://serwis-${last}.example/`, additional_categories: ["Coffee store", "Repair service"], total_photos: 40 + last, services: last % 2 ? [{ title: "Naprawa ekspresów" }] : undefined, rating: { value: 4.5, votes_count: 200 + last } });
    }
    // An article names the firm that is asked about. Of a search for a hundred, which is about our own firm, only one paper wrote.
    if (name === "google_news") {
      first.items = (data.depth === 100 ? items.slice(1, 2) : items).map((item) => ({ ...item, ...Object.fromEntries(["title", "snippet"].map((key) => [key, String(item[key]).replaceAll("Rywal", String(first.keyword).replaceAll('"', ""))])) }));
      Object.assign(first, { items_count: (first.items as unknown[]).length, se_results_count: (first.items as unknown[]).length });
    }
    // The firm whose number ends with a zero has posted nothing.
    if (name === "business_updates" && String(data.keyword).endsWith("0")) Object.assign(first, { items: null, items_count: 0 });
    // The newest one was written two days ago, and the others as long before it as in the recorded answer.
    if (["google_reviews", "google_news", "business_updates"].includes(name) && first.items) {
      const items = first.items as Record<string, unknown>[];
      const at = (value: unknown) => Date.parse(String(value).replace(" +00:00", "Z").replace(" ", "T"));
      const later = Date.now() - 2 * 86_400_000 - Math.max(...items.map(({ timestamp }) => at(timestamp)));
      for (const item of items) for (const key of ["timestamp", "owner_timestamp"]) if (item[key]) item[key] = stamp(at(item[key]) + later);
      first.items = items.slice(0, Number(data.depth));
      first.items_count = (first.items as unknown[]).length;
    }
    if (name === "lighthouse") Object.assign(first, { requestedUrl: data.url, finalUrl: data.url });
    // Asked without search, a model names no source.
    if (name === "claude_model" && data.web_search === false) Object.assign(first, { web_search: false, fan_out_queries: null, search_results: null, items: [{ type: "message", sections: [{ type: "text", text: "Nie mam o tej firmie danych.", annotations: null }] }] });
    // The last of the firms is one the database does not know.
    if (name === "mentions_compared") {
      const known = (data.targets as { key: string }[]).slice(0, -1).map(({ key }, i) => ({ ...items[0], key, total: { mentions: 3 + 4 * i, ai_search_volume: 120 } }));
      Object.assign(first, { total_count: known.length, items_count: known.length, items: known });
    }
    if (name === "domain_technologies") Object.assign(first, { domain: data.target }, siteAt(String(data.target))?.technologies && { technologies: siteAt(String(data.target))!.technologies });
    // Asked by name or by category, the listings come as they are.
    if ((name === "listings" && data.filters) || name === "domain_age") {
      const domain = (data.filters as string[])[2];
      const none = name === "listings" && siteAt(domain)?.listing === null;
      items[0].domain = domain;
      if (none) Object.assign(first, { total_count: 0, count: 0, items_count: undefined, items: null });
    }
    // A website stands for its own name, unless the name belongs to others.
    const named = name !== "google_results" ? undefined : (siteNamed(String(first.keyword)) ?? (data.device === "mobile" ? siteOffering(String(first.keyword)) : undefined));
    if (named?.sharedName) for (const item of items) if (item.type === "organic") item.title = `${named.profile!.brand} w innym mieście`;
    // Who has no listing is on no map: a map that is shown holds other firms, and there is no panel.
    if (named?.listing === null) {
      const rest = items.filter(({ type }) => type !== "knowledge_graph").map((item) => (item.type === "local_pack" ? { ...item, title: "Inny Serwis", domain: "inny-serwis.example", cid: "990" } : item));
      items.splice(0, items.length, ...rest);
      Object.assign(first, { item_types: (first.item_types as string[]).filter((type) => rest.some((one) => one.type === type)), items_count: rest.length });
    }
    if (named && !named.sharedName) for (const item of items) if (item.domain === "example.com") Object.assign(item, { domain: named.host, url: `https://${named.host}/` }, item.type === "organic" && { title: pagesAt(named.host)[0].title });
    if (name === "google_maps") {
      const last = items.at(-1)!;
      const others = Array.from({ length: 21 }, (_, i) => ({ ...last, rank_group: i + 4, rank_absolute: i + 5, title: `Serwis numer ${i + 4}`, cid: `30${i}`, place_id: `map-${i}`, phone: `+4812000001${i}` }));
      first.items = [...items, ...others].filter(({ cid }) => cid !== "1000000000000000001" || siteOffering(String(first.keyword))?.listing !== null);
      first.items_count = (first.items as unknown[]).length;
    }
    // Two needs nobody of ours answers: other websites fill both pages of results.
    const need = name === "google_results" && data.depth === 20 ? (/kamienia|wyczyścić/.test(String(first.keyword)) ? "poradnik" : /ciśnieniow/.test(String(first.keyword)) ? "warsztat" : null) : null;
    if (need) {
      const [row] = items.filter(({ type }) => type === "organic");
      const rows = Array.from({ length: 20 }, (_, i) => ({ ...row, rank_group: i + 1, rank_absolute: i + 1, domain: `${need}-${i + 1}.example`, url: `https://${need}-${i + 1}.example/`, title: `${need} ${i + 1}` }));
      first.items = [...rows, ...items.filter(({ type }) => type === "people_also_ask")];
      Object.assign(first, { items_count: 21, pages_count: 2 });
    }
    // The recorded answer is a short one. For a search of ten it holds all there is, so that it reads as whole.
    if (name === "google_results" && data.depth === 10) first.se_results_count = items.filter((item) => item.type === "organic").length;
    const [, listed] = /^site:(\S+)$/.exec(String(first.keyword)) ?? [];
    if (listed && name === "google_results") {
      const rows = pagesAt(listed).map(({ url, title }, i) => ({ type: "organic", rank_group: i + 1, rank_absolute: i + 1, domain: listed, url, title }));
      Object.assign(first, { items: rows, items_count: rows.length, item_types: rows.length ? ["organic"] : [], se_results_count: rows.length });
    }
    if (["site_rank", "site_phrases", "site_pages"].includes(name) && siteAt(String(data.target))?.young) Object.assign(first, { items: null, items_count: 0, total_count: 0 });
    const holder = name === "listings" ? (data.filters ? siteAt((data.filters as string[])[2]) : siteNamed(String(data.title))) : undefined;
    if (holder?.listing === null) Object.assign(first, { total_count: 0, count: 0, items_count: undefined, items: null });
    else if (holder && holder.host !== "kowalski.example" && !holder.sharedName) {
      Object.assign(items[0], { title: holder.profile?.brand ?? holder.host, domain: holder.host, url: `https://${holder.host}/` });
      if (holder.listing === "twice") Object.assign(first, { items: [items[0], { ...items[0], cid: "1000000000000000009", place_id: "invented-place-9" }], items_count: 2, total_count: 2 });
    }
    if (name === "listings" && data.categories) {
      const others = Array.from({ length: 8 }, (_, i) => ({ ...items[0], title: `Serwis numer ${i + 1}`, cid: `20${i}`, place_id: `other-${i}`, domain: null, url: null, phone: `+4812000000${i}`, address_info: { address: `Krótka ${i + 1}`, city: "Kraków" }, rating: { value: 4.5, votes_count: 10 * (i + 1) } }));
      Object.assign(first, { items: [items[0], ...others], items_count: 9, total_count: 9 });
    }
    return [{ ...first, ...changed }, ...result.slice(1)];
  }

  const server = createServer(async (request, response) => {
    if (request.headers.host?.endsWith(".example")) return answerAs(request, response);
    const path = new URL(request.url ?? "/", "http://fake").pathname.slice(1);
    const text = await body(request);
    const other = Object.keys(others).find((start) => `/${path}`.startsWith(start));
    if (other) return others[other](request, response, text);
    const json = (value: unknown, status = 200) => {
      const packed = gzipSync(JSON.stringify(value));
      response.writeHead(status, { "content-type": "application/json", "content-encoding": "gzip", "content-length": packed.length }).end(packed);
    };
    if (path === "health") return json({ ok: true });
    if (path === "control") {
      const { reset: again, balance: amount, edit, files, ...rest } = JSON.parse(text) as Behaviour & { reset?: boolean; balance?: number; edit?: Parameters<typeof editPage>[0]; files?: Record<string, string> };
      // An edit of a website leaves the behaviour as it is.
      if (edit) return editPage(edit), json({ ok: true });
      if (files) return Object.entries(files).forEach(([at, said]) => FILES.set(at, said)), json({ ok: true });
      if (again) reset();
      if (amount !== undefined) balance = amount;
      behaviour = rest;
      return json({ ok: true });
    }
    if (path === "log") return json({ log, mostOpen, tasks });

    // The pictures lie on the provider's host for anybody who has the address: a password sent there would be given away.
    if (path.startsWith("cdn/screenshot/")) return void response.writeHead(request.headers.authorization ? 400 : 200, { "content-type": "image/png", "content-length": PICTURE.length }).end(PICTURE);

    const envelope = (list: unknown[], status = 20000) => json({ version: "0.1.fake", status_code: status, status_message: "invented message", time: "0 sec.", cost: 0, tasks_count: list.length, tasks_error: 0, tasks: status === 20000 ? list : null });
    const free = (result: unknown, status = 20000) => envelope([{ id: randomUUID(), status_code: status, status_message: "Ok.", cost: 0, result_count: 1, path: path.split("/"), data: {}, result }]);
    const { login, password } = FAKE_LOGIN;
    if (request.headers.authorization !== `Basic ${Buffer.from(`${login}:${password}`).toString("base64")}`) return json({ status_code: 40100, status_message: `not authorized: ${request.headers.authorization}`, tasks: null }, 401);

    const route = path.replace(/^v3\//, "");
    const posted = (text ? JSON.parse(text) : [{}]) as Record<string, unknown>[];
    if (behaviour.slowFreeMs && /^appendix\/user_data$|\/(id_list|tasks_ready)$/.test(route)) await new Promise((done) => setTimeout(done, behaviour.slowFreeMs));
    if (route === "appendix/user_data") return behaviour.breaks === "silent" ? undefined : free([{ login, money: { total: 100, balance } }]);
    if (route.endsWith("/id_list")) {
      log.push({ path: route, tags: [] });
      if (behaviour.list === "fails") return envelope([], 50000);
      const family = route.split("/")[0];
      const shown = behaviour.list === "empty" ? [] : tasks.filter((task) => task.endpoint.startsWith(family)).sort((a, b) => b.at - a.at);
      const { offset = 0, limit = 1000 } = posted[0] as { offset?: number; limit?: number };
      return free(shown.slice(offset, offset + limit).map((task) => ({ id: task.id, url: `v3/${task.endpoint}`, status: "20000", cost: task.cost, metadata: behaviour.list === "no_tags" ? { ...task.data, tag: undefined } : task.data })));
    }

    const prefix = Object.keys(PATHS).find((one) => route.startsWith(one));
    const name = prefix && PATHS[prefix];
    if (!prefix || !name) return envelope([], 40402);
    if (route.endsWith("/tasks_ready")) return free(behaviour.hold ? [] : tasks.filter((task) => task.endpoint === prefix && !task.collected).map(({ id, tag }) => ({ id, tag })));

    log.push({ path: route, tags: posted.map((one) => String(one.tag)) });
    const now = behaviour.of && !route.includes(behaviour.of) ? {} : behaviour;
    if (now.once) behaviour = {};
    mostOpen = Math.max(mostOpen, ++open);
    response.on("close", () => open--);
    if (now.slowMs) await new Promise((done) => setTimeout(done, now.slowMs));
    if (now.redirect) return response.writeHead(307, { location: now.redirect }).end();
    if (now.raw && "text" in now.raw) return response.writeHead(now.raw.status, { "content-type": "text/html" }).end(now.raw.text);
    if (now.raw) return response.writeHead(200, { "content-encoding": "gzip" }).end(gzipSync(Buffer.alloc(now.raw.zerosMb * 1024 * 1024)));
    if (now.code?.at === "top") return envelope([], now.code.status);
    if (balance <= 0 && !/\/task_get\/|on_page\/summary\//.test(route)) return envelope([], 40200);

    const collect = /(?:\/task_get\/(?:advanced\/)?|on_page\/summary\/)(.+)$/.exec(route)?.[1];
    if (collect) {
      const task = tasks.find(({ id }) => id === collect);
      if (!task) return free(null, 40401);
      const about = { id: task.id, data: task.data, path: path.split("/") };
      if (now.hold) return envelope([{ ...about, status_code: 40602, cost: 0, result: null }]);
      task.collected = true;
      if (now.breaks === "after") return request.socket.destroy();
      return envelope([now.code ? { ...about, status_code: now.code.status, cost: now.code.cost ?? 0, result: null } : { ...about, status_code: 20000, cost: task.cost, result: resultOf(name, task.data, now.result) }]);
    }

    const { cost } = fixture(name);
    const isOrder = route.endsWith("/task_post");
    const made = posted.map((sent) => {
      const data = { api: route.split("/")[0], ...sent, ...("keyword" in sent && { keyword: decoded(String(sent.keyword)) }) };
      if (now.code) return { id: randomUUID(), status_code: now.code.status, status_message: "invented message", cost: now.code.cost ?? 0, data, result: now.result ? resultOf(name, sent, now.result) : null };
      const task: Task = { id: randomUUID(), tag: sent.tag as string | undefined, endpoint: prefix, data, cost, at: Date.now(), collected: !isOrder };
      tasks.push(task);
      balance -= cost;
      return isOrder ? { id: task.id, status_code: 20100, cost, data, result: null } : { id: name === "crawl_pages" || name === "crawl_links" ? String(sent.id) : task.id, status_code: 20000, cost, data, result: resultOf(name, sent, now.result) };
    });
    if (now.breaks === "after") return request.socket.destroy();
    if (now.breaks === "silent") return;
    return envelope(made);
  });
  await new Promise<void>((listening) => server.listen(port, host, listening));
  const url = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  return {
    url,
    control: (next: Behaviour & { reset?: boolean; balance?: number }) => {
      if (next.reset) reset();
      if (next.balance !== undefined) balance = next.balance;
      behaviour = { ...next };
    },
    /** How often each tag was given to the provider. */
    get sent() {
      return log.flatMap(({ path: to, tags }) => (/\/id_list$|\/task_get\/|on_page\/summary\//.test(to) ? [] : tags));
    },
    get tasks() {
      return tasks;
    },
    get log() {
      return log;
    },
    get mostOpen() {
      return mostOpen;
    },
    close: () => new Promise<void>((closed) => (server.closeAllConnections(), server.close(() => closed()))),
  };
}
export type Fake = Awaited<ReturnType<typeof startFake>>;
