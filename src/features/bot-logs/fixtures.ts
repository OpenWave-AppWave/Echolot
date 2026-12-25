// The same visits as each server writes them. Addresses are from the networks kept for documentation; 192.0.2.0/24 is the
// one that the fake lists give to every bot.

export const GPT = "Mozilla/5.0 AppleWebKit/537.36 (KHTML, like Gecko); compatible; GPTBot/1.4; +https://openai.com/gptbot";
export const CHATGPT = "Mozilla/5.0 AppleWebKit/537.36 (KHTML, like Gecko); compatible; ChatGPT-User/1.0; +https://openai.com/bot";
export const GOOGLE = "Mozilla/5.0 (compatible; Googlebot/2.1; +http://www.google.com/bot.html)";
export const PERSON = "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/143.0.0.0 Safari/537.36";

export type Visit = { at: Date; ip?: string; agent?: string; path?: string; status?: number; host?: string; method?: string };
const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const two = (value: number) => String(value).padStart(2, "0");
const full = (visit: Visit) => ({ ip: "192.0.2.10", agent: GPT, path: "/", status: 200, host: "www.example.com", method: "GET", ...visit });

/** In a zone two hours ahead, so that a day may be another one in UTC. */
export function nginx(visit: Visit, behind = "") {
  const { at, ip, agent, path, status, method } = full(visit);
  const there = new Date(at.getTime() + 7_200_000);
  return `${ip} - - [${two(there.getUTCDate())}/${MONTHS[there.getUTCMonth()]}/${there.getUTCFullYear()}:${two(there.getUTCHours())}:${two(there.getUTCMinutes())}:${two(there.getUTCSeconds())} +0200] "${method} ${path} HTTP/2.0" ${status} 512 "-" "${agent}"${behind}`;
}
export const apache = (visit: Visit) => `${full(visit).host}:443 ${nginx(visit)} 731 8123`;
export function caddy(visit: Visit) {
  const { at, ip, agent, path, status, host, method } = full(visit);
  return JSON.stringify({ level: "info", ts: at.getTime() / 1000 + 0.25, logger: "http.log.access", msg: "handled request", request: { remote_ip: ip, remote_port: "41342", client_ip: ip, proto: "HTTP/2.0", method, host, uri: path, headers: { "User-Agent": [agent], Accept: ["*/*"] } }, duration: 0.001, size: 512, status, resp_headers: { "Content-Type": ["text/html"], "X-Cache": ["MISS"] } });
}
export function traefik(visit: Visit) {
  const { at, ip, agent, path, status, host, method } = full(visit);
  return JSON.stringify({ ClientAddr: `${ip}:41342`, ClientHost: ip, DownstreamContentSize: 512, DownstreamStatus: status, RequestHost: host, RequestMethod: method, RequestPath: path, StartUTC: at.toISOString().replace("Z", "123456Z"), "request_User-Agent": agent, time: at.toISOString() });
}
export const docker = (line: string) => JSON.stringify({ log: `${line}\n`, stream: "stdout", time: "2026-12-20T10:00:00.1Z" });
