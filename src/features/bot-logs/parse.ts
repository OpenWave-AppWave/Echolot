// Reads one line of a server's log. The formats: combined of nginx and Apache, also with a host in front or more fields behind;
// JSON of Caddy and Traefik, also as Docker stores it; and the app's own, with tabs. Anything else is null, never a guess.
// It costs linear time and never throws: the text is a stranger's.

/** Longer ones are left out. */
export const LONGEST_LINE = 16 * 1024;

export type Line = {
  /** In milliseconds, whole seconds: not every format says more. */
  at: number;
  host: string | null;
  ip: string | null;
  /** The addresses a proxy in front passed on. */
  forwarded: string | null;
  method: string;
  target: string;
  status: number | null;
  bytes: number | null;
  fromCache: boolean | null;
  /** Null: the log does not say who asked. */
  agent: string | null;
};

export const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const given = (text: unknown) => (typeof text === "string" && text !== "" && text !== "-" ? text : null);
// JSON may hold an object here, which Number() cannot always read.
const numberOf = (value: unknown) => (typeof value === "number" || (typeof value === "string" && value !== "") ? Number(value) : NaN);
const statusOf = (value: unknown) => (Number.isInteger(numberOf(value)) && numberOf(value) >= 100 && numberOf(value) <= 599 ? numberOf(value) : null);
const bytesOf = (value: unknown) => (Number.isSafeInteger(numberOf(value)) && numberOf(value) >= 0 ? numberOf(value) : null);
const seconds = (ms: number) => (Number.isFinite(ms) ? Math.floor(ms / 1000) * 1000 : null);
/** The browser has no node:net, but its own reader of addresses knows IPv6. */
export const isIp = (text: string) => /^(?:(?:25[0-5]|2[0-4]\d|1?\d?\d)(?:\.(?!$)|$)){4}$/.test(text) || (/^[\da-f.]*:[\da-f.:]*$/i.test(text) && URL.canParse(`http://[${text}]`));

const TIME = /\[(\d\d)\/([A-Z][a-z]{2})\/(\d{4}):(\d\d):(\d\d):(\d\d) ([+-])(\d\d)(\d\d)\] /y;
const QUOTED = String.raw`"((?:[^"\\]|\\.)*)"`;
const REST = new RegExp(`${QUOTED} (\\d{3}|-) (\\d+|-)(?: ${QUOTED} ${QUOTED}(?: ${QUOTED})?|\\s*$)`, "y");
const unescaped = (text: string) => text.replace(/\\(["\\])/g, "$1");

function combined(text: string): Line | null {
  const from = text.indexOf(" [");
  if (from < 0) return null;
  TIME.lastIndex = from + 1;
  const time = TIME.exec(text);
  if (!time) return null;
  REST.lastIndex = TIME.lastIndex;
  const rest = REST.exec(text);
  if (!rest) return null;
  const [, day, month, year, hour, minute, second, sign, ahead, aheadMinutes] = time;
  const at = seconds(Date.UTC(Number(year), MONTHS.indexOf(month), Number(day), Number(hour), Number(minute), Number(second)) - (sign === "-" ? -1 : 1) * (Number(ahead) * 60 + Number(aheadMinutes)) * 60_000);
  if (at === null || !MONTHS.includes(month)) return null;
  const [first, next] = text.slice(0, from).split(" ", 2);
  const hasHost = !isIp(first) && isIp(next ?? "");
  const ip = hasHost ? next : first;
  const [method = "", target = ""] = unescaped(rest[1]).split(" ", 2);
  return { at, host: hasHost ? given(first) : null, ip: given(ip), forwarded: given(rest[6]), method, target, status: statusOf(rest[2]), bytes: rest[3] === "-" ? null : bytesOf(rest[3]), fromCache: null, agent: rest[5] === undefined ? null : given(unescaped(rest[5])) };
}

type Json = Record<string, unknown>;
const isObject = (value: unknown): value is Json => typeof value === "object" && value !== null && !Array.isArray(value);

/** The address of the connection, and what a proxy passed on: servers put a forwarded address, which a visitor can write, in the place of the visitor's. */
const cameFrom = (connection: string | null, visitor: string | null, header: string | null) => ({ ip: connection ?? visitor, forwarded: header ?? (connection === null || visitor === connection ? null : visitor) });

/** What the headers of an answer say about a cache on its way. Null: they say nothing. */
export function cacheOf(header: (name: string) => string | null): boolean | null {
  const [cloudflare, other, age] = [header("Cf-Cache-Status"), header("X-Cache"), header("Age")];
  if (cloudflare === null && other === null && age === null) return null;
  return /^(?:hit|stale|updating|revalidated)$/i.test(cloudflare ?? "") || /\bhit\b/i.test(other ?? "") || Number(age) > 0;
}

function json(text: string, isOuter: boolean): Line | null {
  let entry: unknown;
  try {
    entry = JSON.parse(text);
  } catch {
    return null;
  }
  if (!isObject(entry)) return null;
  // How Docker stores what a container prints.
  if (isOuter && typeof entry.log === "string" && typeof entry.stream === "string") return parseLine(entry.log.trimEnd(), false);
  if (isObject(entry.request)) {
    const { request, ts } = entry;
    const header = (from: unknown) => (name: string) => {
      const value = isObject(from) ? from[name] : null;
      return given(Array.isArray(value) ? value.filter((one) => typeof one === "string").join(", ") : value);
    };
    const at = typeof ts === "number" ? seconds(ts * 1000) : typeof ts === "string" && /^\d{4}-\d\d-\d\dT.*(?:Z|[+-]\d\d:?\d\d)$/.test(ts) ? seconds(Date.parse(ts)) : null;
    if (at === null || typeof request.uri !== "string" || typeof request.method !== "string") return null;
    const asked = header(request.headers);
    return { at, host: given(request.host), ...cameFrom(given(request.remote_ip), given(request.client_ip), asked("X-Forwarded-For")), method: request.method, target: request.uri, status: statusOf(entry.status), bytes: bytesOf(entry.size), fromCache: cacheOf(header(entry.resp_headers)), agent: asked("User-Agent") };
  }
  if (typeof entry.RequestPath !== "string" || typeof entry.RequestMethod !== "string") return null;
  const said = (name: string) => given(entry[name]);
  const at = seconds(Date.parse(said("StartUTC") ?? said("time") ?? ""));
  if (at === null) return null;
  return {
    at, host: said("RequestHost"), ...cameFrom(said("ClientAddr")?.replace(/:\d+$/, "").replace(/^\[|\]$/g, "") ?? null, said("ClientHost"), said("request_X-Forwarded-For")), method: entry.RequestMethod, target: entry.RequestPath,
    status: statusOf(entry.DownstreamStatus), bytes: bytesOf(entry.DownstreamContentSize), fromCache: cacheOf((name) => said(`downstream_${name}`) ?? said(`origin_${name}`)), agent: said("request_User-Agent"),
  };
}

const OWN = "b1";
const CACHE = { hit: true, miss: false } as Record<string, boolean>;
const plain = (value: string | number | null) => (value === null ? "-" : String(value).replace(/[\t\r\n]/g, " "));
/** A line of the app's own format: what the browser sends of a file, with nothing in it that is not kept. */
export const writeLine = ({ at, host, ip, forwarded, method, target, status, bytes, fromCache, agent }: Line) =>
  [OWN, new Date(at).toISOString(), plain(host), plain(ip), plain(forwarded), plain(method), plain(target), plain(status), plain(bytes), fromCache === null ? "-" : fromCache ? "hit" : "miss", plain(agent)].join("\t");

function own(text: string): Line | null {
  const [, time, host, ip, forwarded, method, target, status, bytes, cache, agent, ...more] = text.split("\t");
  const at = seconds(Date.parse(time));
  if (at === null || agent === undefined || more.length) return null;
  return { at, host: given(host), ip: given(ip), forwarded: given(forwarded), method, target, status: statusOf(status), bytes: bytes === "-" ? null : bytesOf(bytes), fromCache: CACHE[cache] ?? null, agent: given(agent) };
}

export function parseLine(text: string, isOuter = true): Line | null {
  if (text.length > LONGEST_LINE) return null;
  if (text.startsWith("{")) return json(text, isOuter);
  return text.startsWith(`${OWN}\t`) ? own(text) : combined(text);
}
