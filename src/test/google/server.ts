import { createHash, randomUUID } from "node:crypto";
import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";

// A fake Google with invented data: tokens, the consent screen, the two lists of properties, the reports, the sitemaps and
// the inspection. It runs inside a test, or in the service of compose.dev.yaml, so it uses nothing but Node.js.

export const FAKE_CLIENT = { id: "invented-client.apps.googleusercontent.com", secret: "invented-client-secret" };

export type FakeProperty = { id: string; name: string; uri: string | null; timeZone?: string };
export type Access = { sites: string[]; properties: FakeProperty[] };

const KOWALSKI: Access = {
  sites: ["https://www.kowalski.example/", "sc-domain:kowalski.example"],
  properties: [{ id: "111", name: "Serwis Kowalski", uri: "https://www.kowalski.example", timeZone: "Europe/Warsaw" }],
};
export const STUDIO: Access = { sites: ["sc-domain:studio.example"], properties: [{ id: "222", name: "Studio", uri: "https://studio.example", timeZone: "Europe/London" }] };
/** Three accounts of one person: with the site, with nothing, with somebody else's site. */
export const ACCOUNTS: Record<string, Access> = { "owner@example.com": KOWALSKI, "private@example.com": { sites: [], properties: [] }, "agency@example.com": STUDIO };

export type Behaviour = {
  /** What the service account sees: nothing until somebody gives it access. */
  service?: Partial<Access>;
  accounts?: Record<string, Access>;
  /** Signed-in accounts whose access was taken away. */
  revoked?: string[];
  /** The key of the service account no longer works; the API is off; the limit is used up; no AI impressions. */
  keyGone?: boolean;
  apiOff?: boolean;
  quota?: boolean;
  noAiRows?: boolean;
  /** The list of properties comes empty, as if cut; each property still answers. */
  listCut?: boolean;
  /** The last day either report has data for (3 days ago without it), and how many days back it goes (70). */
  until?: string;
  days?: number;
  queries?: string[];
  /** This many rows of pages with queries on the last day, to be paged through. */
  bulk?: number;
  /** After this many reports the limit is used up. */
  quotaAfter?: number | null;
  /** No key event is set in the property, and none is counted. */
  noKeyEvents?: boolean;
  /** Addresses containing one of these are not in the index. */
  outOfIndex?: string[];
  /** One more session from ChatGPT: the visit of a connection test, as day and "HHMM" in the property's zone. */
  visit?: { day: string; time: string } | null;
};

const SERVICE = "service";
const part = (text: string | undefined) => JSON.parse(Buffer.from(text ?? "", "base64url").toString("utf8")) as Record<string, unknown>;

const DAY_MS = 86_400_000;
const before = (day: string, days: number) => new Date(Date.parse(`${day}T12:00:00Z`) - days * DAY_MS).toISOString().slice(0, 10);

/** The days of a question that the fake has data for, the oldest first. */
function daysOf({ until = before(new Date().toISOString().slice(0, 10), 3), days = 70 }: Behaviour, startDate: string, endDate: string) {
  return Array.from({ length: days }, (_, i) => before(until, days - 1 - i)).filter((day) => day >= startDate && day <= endDate);
}

type SearchBody = { startDate?: string; endDate?: string; scope?: string; dimensions?: string[]; startRow?: number; rowLimit?: number };

function searchRows(behaviour: Behaviour, property: string, { startDate, endDate, scope, dimensions = [], startRow = 0, rowLimit = 1000 }: SearchBody) {
  const ai = scope === "generativeAi";
  if (ai && behaviour.noAiRows) return [];
  const site = property.startsWith("sc-domain:") ? `https://${property.slice("sc-domain:".length)}` : property.replace(/\/$/, "");
  const pages = [`${site}/`, `${site}/cennik`];
  const queries = behaviour.queries ?? ["serwis ekspresów kowalski", "naprawa ekspresu cena", "naprawa ekspresów łódź"];
  const what = dimensions.slice(1).join(",");
  const values: string[][] =
    what === "page" ? pages.map((page) => [page]) : what === "query" ? queries.map((query) => [query]) : what === "page,query" ? queries.map((query) => [pages[0], query]) : what === "country" ? [["pol"]] : what === "device" ? [["MOBILE"]] : [[]];
  const [clicks, impressions] = ai ? [1, 8] : what ? [1, 10] : [3, 40];
  const row = (keys: string[]) => ({ keys, clicks, impressions, ctr: clicks / impressions, ...(!ai && { position: 4.2 }) });
  if (!startDate || !endDate) return [row(dimensions.map((one) => (one === "date" ? "2026-12-20" : `invented ${one}`)))];
  const days = daysOf(behaviour, startDate, endDate);
  const rows = days.flatMap((day) => values.map((keys) => row([day, ...keys])));
  const last = behaviour.until ?? days.at(-1);
  if (behaviour.bulk && what === "page,query" && days.includes(last!)) rows.push(...Array.from({ length: behaviour.bulk }, (_, i) => row([last!, pages[0], `fraza ${i}`])));
  return rows.slice(startRow, startRow + rowLimit);
}

type ReportBody = { dateRanges: [{ startDate: string; endDate: string }]; dimensions: { name: string }[]; metrics: { name: string }[]; dimensionFilter?: { filter: { fieldName: string; stringFilter: { matchType: string; value: string } } }; offset?: number; limit?: number };

const session = (sessionSource: string, sessionMedium: string, sessionDefaultChannelGroup: string, landingPage: string, sessions: number) => ({ sessionSource, sessionMedium, sessionDefaultChannelGroup, landingPage, sessions, keyEvents: 0, eventName: "page_view", time: "1000" });
const SESSIONS = [session("google", "organic", "Organic Search", "/", 14), session("(direct)", "(none)", "Direct", "/", 5), session("chatgpt.com", "referral", "Referral", "/cennik", 2), session("perplexity.ai", "referral", "Referral", "/", 1)];
const KEY_EVENTS = [["generate_lead", "google", "organic"], ["phone_click", "chatgpt.com", "referral"], ["generate_lead", "newsletter", "email"]];

function reportRows(behaviour: Behaviour, { dateRanges: [{ startDate, endDate }], dimensions, metrics, dimensionFilter, offset = 0, limit = 10_000 }: ReportBody) {
  const names = dimensions.map(({ name }) => name);
  const keyEvents = metrics[0].name === "keyEvents";
  const visit = behaviour.visit;
  const days = daysOf(behaviour, startDate, endDate);
  if (visit && visit.day >= startDate && visit.day <= endDate && !days.includes(visit.day)) days.push(visit.day);
  const sums = new Map<string, { keys: string[]; values: number[] }>();
  for (const day of days) {
    const sessions = [...(!behaviour.visit || (behaviour.until ?? "") >= day || day !== visit?.day ? SESSIONS : []), ...(visit?.day === day ? [{ ...session("chatgpt.com", "referral", "Referral", "/cennik", 1), time: visit.time }] : [])];
    const rows = keyEvents && !behaviour.noKeyEvents ? KEY_EVENTS.map(([eventName, source, medium]) => ({ ...session(source, medium, "Referral", "/", 0), eventName, keyEvents: 1 })) : keyEvents ? [] : sessions;
    for (const row of rows) {
      const value = (name: string) => (name === "date" ? day.replaceAll("-", "") : name === "dateHourMinute" ? `${day.replaceAll("-", "")}${row.time}` : String(row[name as keyof typeof row]));
      if (dimensionFilter) {
        const { fieldName, stringFilter } = dimensionFilter.filter;
        const held = value(fieldName);
        if (!(stringFilter.matchType === "EXACT" ? held === stringFilter.value : new RegExp(`^(?:${stringFilter.value})$`, "i").test(held))) continue;
      }
      const keys = names.map(value);
      const found = sums.get(keys.join("\u0001")) ?? { keys, values: metrics.map(() => 0) };
      found.values = metrics.map(({ name }, i) => found.values[i] + Number(row[name as keyof typeof row]));
      sums.set(keys.join("\u0001"), found);
    }
  }
  const all = [...sums.values()];
  return { rowCount: all.length, rows: all.slice(offset, offset + limit).map(({ keys, values }) => ({ dimensionValues: keys.map((value) => ({ value })), metricValues: values.map((value) => ({ value: String(value) })) })) };
}

export function fakeGoogle() {
  let behaviour: Behaviour = {};
  let codes = new Map<string, { account: string; challenge: string; redirect: string }>();
  let asked: string[] = [];
  let reports = 0;
  const control = ({ reset, ...next }: Behaviour & { reset?: boolean }) => {
    if (reset) [behaviour, codes, asked, reports] = [{}, new Map(), [], 0];
    if ("quotaAfter" in next) reports = 0;
    behaviour = { ...behaviour, ...next };
  };
  const accessOf = (account: string): Access => (account === SERVICE ? { sites: [], properties: [], ...behaviour.service } : ((behaviour.accounts ?? ACCOUNTS)[account] ?? { sites: [], properties: [] }));

  async function handle(request: IncomingMessage, response: ServerResponse, text: string) {
    const url = new URL(request.url ?? "/", "http://fake");
    const path = url.pathname.replace(/^\/google/, "");
    const json = (value: unknown, status = 200) => response.writeHead(status, { "content-type": "application/json" }).end(JSON.stringify(value));
    if (path === "/control") return control(JSON.parse(text)), json({ ok: true });
    if (path === "/log") return json({ asked });
    asked.push(`${request.method} ${path}`);

    if (path === "/o/oauth2/v2/auth") {
      const query = Object.fromEntries(url.searchParams);
      const back = (params: Record<string, string>) => `${query.redirect_uri}?${new URLSearchParams({ state: query.state, ...params })}`.replaceAll("&", "&amp;");
      const links = Object.keys(behaviour.accounts ?? ACCOUNTS).map((account) => {
        const code = randomUUID();
        codes.set(code, { account, challenge: query.code_challenge, redirect: query.redirect_uri });
        return `<li><a href="${back({ code })}">${account}</a></li>`;
      });
      return response.writeHead(200, { "content-type": "text/html; charset=utf-8" }).end(`<!doctype html><title>Fake sign in</title><h1>Choose an account</h1><ul>${links.join("")}</ul><a href="${back({ error: "access_denied" })}">Cancel</a>`);
    }

    if (path === "/token") {
      const form = new URLSearchParams(text);
      const refused = (error: string, status = 400) => json({ error, error_description: "invented message" }, status);
      if (form.get("grant_type") === "urn:ietf:params:oauth:grant-type:jwt-bearer") {
        const [header, claims, signature] = (form.get("assertion") ?? "").split(".");
        const about = signature ? part(claims) : {};
        if (behaviour.keyGone || !signature || part(header).alg !== "RS256" || about.aud !== "https://oauth2.googleapis.com/token" || !String(about.scope).includes("analytics.readonly") || !String(about.scope).includes("webmasters.readonly")) return refused("invalid_grant");
        return json({ access_token: `access:${SERVICE}`, expires_in: 3599 });
      }
      if (form.get("client_id") !== FAKE_CLIENT.id || form.get("client_secret") !== FAKE_CLIENT.secret) return refused("invalid_client", 401);
      if (form.get("grant_type") === "refresh_token") {
        const account = form.get("refresh_token")?.replace(/^refresh:/, "") ?? "";
        return (behaviour.revoked ?? []).includes(account) ? refused("invalid_grant") : json({ access_token: `access:${account}`, expires_in: 3599 });
      }
      const code = codes.get(form.get("code") ?? "");
      codes.delete(form.get("code") ?? "");
      const challenge = createHash("sha256").update(form.get("code_verifier") ?? "").digest("base64url");
      if (!code || code.challenge !== challenge || code.redirect !== form.get("redirect_uri")) return refused("invalid_grant");
      const id = `x.${Buffer.from(JSON.stringify({ email: code.account })).toString("base64url")}.x`;
      return json({ access_token: `access:${code.account}`, refresh_token: `refresh:${code.account}`, id_token: id, expires_in: 3599 });
    }

    const account = /^Bearer access:(.+)$/.exec(request.headers.authorization ?? "")?.[1];
    if (!account || (behaviour.revoked ?? []).includes(account)) return json({ error: { code: 401, status: "UNAUTHENTICATED" } }, 401);
    if (behaviour.apiOff) return json({ error: { code: 403, status: "PERMISSION_DENIED", details: [{ reason: "SERVICE_DISABLED" }] } }, 403);
    if (behaviour.quota) return json({ error: { code: 429, status: "RESOURCE_EXHAUSTED" } }, 429);
    const { sites, properties } = accessOf(account);
    if (path === "/webmasters/v3/sites") return json(sites.length ? { siteEntry: sites.map((siteUrl) => ({ siteUrl, permissionLevel: "siteRestrictedUser" })) } : {});
    if (path === "/v1beta/accountSummaries") return json(properties.length && !behaviour.listCut ? { accountSummaries: [{ propertySummaries: properties.map(({ id, name }) => ({ property: `properties/${id}`, displayName: name })) }] } : {});
    const found = /^\/v1beta\/properties\/(\d+)(\/dataStreams)?$/.exec(path);
    const property = found && properties.find(({ id }) => id === found[1]);
    if (property) return json(found![2] ? { dataStreams: property.uri ? [{ type: "WEB_DATA_STREAM", webStreamData: { defaultUri: property.uri } }] : [] } : { displayName: property.name, timeZone: property.timeZone ?? "Europe/Warsaw" });
    const used = () => behaviour.quotaAfter != null && ++reports > behaviour.quotaAfter && (json({ error: { code: 429, status: "RESOURCE_EXHAUSTED" } }, 429), true);
    const search = /^\/webmasters\/v3\/sites\/([^/]+)\/(searchAnalytics\/query|sitemaps)$/.exec(path);
    if (search && sites.includes(decodeURIComponent(search[1]))) {
      if (used()) return;
      const property = decodeURIComponent(search[1]);
      if (search[2] === "sitemaps") return json({ sitemap: [{ path: "https://example.com/sitemap.xml", errors: "0", warnings: "1", lastDownloaded: "2026-12-20T11:30:00Z" }] });
      const rows = searchRows(behaviour, property, JSON.parse(text) as SearchBody);
      return json({ ...(rows.length && { rows }), responseAggregationType: "byProperty" });
    }
    if (path === "/v1/urlInspection/index:inspect") {
      const { siteUrl, inspectionUrl } = JSON.parse(text) as { siteUrl: string; inspectionUrl: string };
      if (sites.includes(siteUrl)) {
        if (used()) return;
        const out = (behaviour.outOfIndex ?? []).some((part) => inspectionUrl.includes(part));
        return json({ inspectionResult: { indexStatusResult: { verdict: out ? "NEUTRAL" : "PASS", coverageState: out ? "Crawled - currently not indexed" : "Submitted and indexed", lastCrawlTime: "2026-12-20T11:30:00Z", googleCanonical: inspectionUrl } } });
      }
    }
    const data = /^\/v1beta\/properties\/(\d+)(:runReport|\/keyEvents)$/.exec(path);
    if (data && properties.some(({ id }) => id === data[1])) {
      if (used()) return;
      if (data[2] === ":runReport") return json(reportRows(behaviour, JSON.parse(text) as ReportBody));
      return json(behaviour.noKeyEvents ? {} : { keyEvents: [{ eventName: "generate_lead" }, { eventName: "phone_click" }] });
    }
    return json({ error: { code: 403, status: "PERMISSION_DENIED" } }, 403);
  }
  return { handle, control, asked: () => asked };
}

export async function startFakeGoogle() {
  const fake = fakeGoogle();
  const server = createServer(async (request, response) => {
    const chunks: Buffer[] = [];
    for await (const chunk of request) chunks.push(chunk as Buffer);
    await fake.handle(request, response, Buffer.concat(chunks).toString("utf8"));
  });
  await new Promise<void>((listening) => server.listen(0, "127.0.0.1", listening));
  return {
    url: `http://127.0.0.1:${(server.address() as AddressInfo).port}`,
    control: fake.control,
    /** The method and path of every request, in order. */
    get asked() {
      return fake.asked();
    },
    close: () => new Promise<void>((closed) => (server.closeAllConnections(), server.close(() => closed()))),
  };
}
