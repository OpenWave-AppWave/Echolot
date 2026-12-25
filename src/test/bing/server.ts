import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";

// A fake Bing Webmaster Tools with invented data. It runs inside a test, or in the service of compose.dev.yaml, so it uses
// nothing but Node.js.

export type FakeSite = { url: string; verified: boolean };
/** A key of the account with the website, one with it under other addresses, one not verified yet, and somebody else's. */
export const KEYS: Record<string, FakeSite[]> = {
  "invented-bing-key": [{ url: "https://www.kowalski.example/", verified: true }, { url: "https://studio.example/", verified: true }],
  "invented-bing-variant": [{ url: "https://kowalski.example/", verified: true }, { url: "http://www.kowalski.example/", verified: true }],
  "invented-bing-unverified": [{ url: "https://www.kowalski.example/", verified: false }],
  "invented-bing-other": [{ url: "https://studio.example/", verified: true }],
};

export type Behaviour = {
  keys?: Record<string, FakeSite[]>;
  /** Keys that were made anew in Bing. */
  revoked?: string[];
  /** The number of Bing's own error for every question but the list of websites. */
  error?: number | null;
  /** The same for the information about one address. */
  pageError?: number | null;
  /** The same for a submission of addresses. */
  submitError?: number | null;
  /** The connection breaks after a submission was taken. */
  breaks?: boolean;
  /** How many addresses may still be submitted today. */
  quota?: number;
  /** The answers of one method, as they are. */
  answers?: Record<string, unknown>;
  /** The first day of the last week with data, and how many weeks there are. */
  week?: string;
  weeks?: number;
  /** Addresses containing one of these: not known, known and not visited, answered with 404, and one Bing says nothing of. */
  unknown?: string[];
  unvisited?: string[];
  broken?: string[];
  silent?: string[];
};

const DAY_MS = 86_400_000;
/** Midnight of the day in Bing's zone, as .NET writes it. */
export const netDate = (day: string) => `/Date(${Date.parse(`${day}T00:00:00-08:00`)}-0800)/`;
export const NEVER = "/Date(-62135568000000-0800)/";
const before = (day: string, days: number) => new Date(Date.parse(`${day}T12:00:00Z`) - days * DAY_MS).toISOString().slice(0, 10);

export function fakeBing() {
  let behaviour: Behaviour = {};
  let asked: string[] = [];
  const control = (next: Behaviour & { reset?: boolean }) => {
    if (next.reset) {
      behaviour = {};
      asked = [];
    }
    behaviour = { ...behaviour, ...next };
  };

  function answerOf(method: string, params: URLSearchParams, sites: FakeSite[]): unknown {
    if (behaviour.answers && method in behaviour.answers) return behaviour.answers[method];
    const site = params.get("siteUrl")!;
    const week = behaviour.week ?? before(new Date().toISOString().slice(0, 10), 10);
    const weeks = Array.from({ length: behaviour.weeks ?? 9 }, (_, i) => before(week, i * 7));
    const stats = (keys: [string, number][]) => weeks.flatMap((day) => keys.map(([Query, Impressions], i) => ({ __type: "QueryStats:#Microsoft.Bing.Webmaster.Api", AvgClickPosition: 3, AvgImpressionPosition: 5, Clicks: 2 - i, Date: netDate(day), Impressions, Query })));
    if (method === "GetUserSites") return sites.map(({ url, verified }) => ({ __type: "Site:#Microsoft.Bing.Webmaster.Api", AuthenticationCode: "INVENTED", DnsVerificationCode: "invented", IsVerified: verified, Url: url }));
    if (method === "GetQueryStats") return stats([["serwis ekspresów kowalski", 20], ["naprawa ekspresu cena", 10]]);
    if (method === "GetPageStats") return stats([[site, 25], [`${site}cennik`, 12]]);
    if (method === "GetCrawlStats") return Array.from({ length: 30 }, (_, i) => ({ AllOtherCodes: 0, Code2xx: 7, Code4xx: 1, CrawlErrors: 1, CrawledPages: 8, Date: netDate(before(week, i - 6)), InIndex: 14, InLinks: 5 }));
    if (method === "GetUrlSubmissionQuota") return { DailyQuota: behaviour.quota ?? 10, MonthlyQuota: 200 };
    if (method === "GetFeeds") return [{ __type: "Feed:#Microsoft.Bing.Webmaster.Api", Compressed: false, FileSize: 900, LastCrawled: netDate("2026-12-17"), Status: "Success", Submitted: netDate("2026-11-02"), Type: "Sitemap", Url: `${site}sitemap.xml`, UrlCount: 14 }];
    if (method === "SubmitUrlBatch") return null;
    if (method === "GetUrlInfo") {
      const url = params.get("url") ?? "";
      const is = (list?: string[]) => !!list?.some((part) => url.includes(part));
      if (is(behaviour.silent)) return null;
      const [discovered, crawled, HttpStatus] = is(behaviour.unknown) ? [NEVER, NEVER, 0] : is(behaviour.unvisited) ? [netDate("2026-12-01"), NEVER, 0] : [netDate("2026-11-02"), netDate("2026-12-18"), is(behaviour.broken) ? 404 : 200];
      return { AnchorCount: 0, DiscoveryDate: discovered, DocumentSize: 0, HttpStatus, IsPage: true, LastCrawledDate: crawled, TotalChildUrlCount: 0, Url: url };
    }
  }

  function handle(request: IncomingMessage, response: ServerResponse, text: string) {
    const json = (body: unknown, status = 200) => void response.writeHead(status, { "content-type": "application/json" }).end(JSON.stringify(body));
    const url = new URL(request.url ?? "/", "http://fake");
    const path = url.pathname.replace(/^\/bing/, "");
    if (path === "/control") {
      control(JSON.parse(text) as Behaviour);
      return json({ ok: true });
    }
    if (path === "/log") return json(asked);
    const method = /^\/webmaster\/api\.svc\/json\/(\w+)$/.exec(path)?.[1] ?? "";
    const key = url.searchParams.get("apikey") ?? "";
    url.searchParams.delete("apikey");
    // A submission says in its body what it is about.
    const posted = request.method === "POST" ? (JSON.parse(text) as { siteUrl: string; urlList: string[] }) : null;
    if (posted) url.searchParams.set("siteUrl", posted.siteUrl);
    asked.push([request.method, method, ...url.searchParams.values(), ...(posted?.urlList ?? [])].join(" "));
    const refused = (ErrorCode: number, Message: string) => json({ ErrorCode, Message }, 400);
    const sites = (behaviour.keys ?? KEYS)[key];
    if (!sites || behaviour.revoked?.includes(key)) return refused(3, "InvalidApiKey");
    if (behaviour.error && method !== "GetUserSites") return refused(behaviour.error, "Invented");
    if (behaviour.pageError && method === "GetUrlInfo") return refused(behaviour.pageError, "Invented");
    if (behaviour.breaks && posted) return void request.socket.destroy();
    if (behaviour.submitError && posted) return refused(behaviour.submitError, "Invented");
    if (method !== "GetUserSites" && !sites.some(({ url: of, verified }) => verified && of === url.searchParams.get("siteUrl"))) return refused(14, "NotAuthorized");
    const d = answerOf(method, url.searchParams, sites);
    return d === undefined ? refused(8, "InvalidParameter") : json({ d });
  }
  return { handle, control, asked: () => asked };
}

export async function startFakeBing() {
  const fake = fakeBing();
  const server = createServer(async (request, response) => {
    const chunks: Buffer[] = [];
    for await (const chunk of request) chunks.push(chunk as Buffer);
    fake.handle(request, response, Buffer.concat(chunks).toString("utf8"));
  });
  await new Promise<void>((listening) => server.listen(0, "127.0.0.1", listening));
  return {
    url: `http://127.0.0.1:${(server.address() as AddressInfo).port}`,
    control: fake.control,
    /** The method of every request with the addresses it asked about, never its key. */
    get asked() {
      return fake.asked();
    },
    close: () => new Promise<void>((closed) => (server.closeAllConnections(), server.close(() => closed()))),
  };
}
