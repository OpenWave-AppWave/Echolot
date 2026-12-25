import { createHash, randomUUID } from "node:crypto";
import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";

// A fake Google with invented data: tokens, the consent screen, the two lists of properties and the search report. It runs
// inside a test, or in the service of compose.dev.yaml, so it uses nothing but Node.js.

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
};

const SERVICE = "service";
const part = (text: string | undefined) => JSON.parse(Buffer.from(text ?? "", "base64url").toString("utf8")) as Record<string, unknown>;

export function fakeGoogle() {
  let behaviour: Behaviour = {};
  let codes = new Map<string, { account: string; challenge: string; redirect: string }>();
  let asked: string[] = [];
  const control = ({ reset, ...next }: Behaviour & { reset?: boolean }) => {
    if (reset) [behaviour, codes, asked] = [{}, new Map(), []];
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
    const report = /^\/webmasters\/v3\/sites\/([^/]+)\/searchAnalytics\/query$/.exec(path);
    if (report && sites.includes(decodeURIComponent(report[1]))) {
      const { scope, dimensions = [] } = JSON.parse(text) as { scope?: string; dimensions?: string[] };
      if (scope === "generativeAi" && behaviour.noAiRows) return json({ responseAggregationType: "byProperty" });
      const row = { keys: dimensions.map((one) => (one === "date" ? "2026-12-20" : `invented ${one}`)), clicks: 3, impressions: 40, ctr: 0.075, ...(scope !== "generativeAi" && { position: 4.2 }) };
      return json({ rows: [row], responseAggregationType: "byProperty" });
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
