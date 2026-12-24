// Reads robots.txt as RFC 9309 and Google describe it. It is written by a stranger, so every step costs linear time.

type Rule = { allow: boolean; path: string };
type Group = { agents: string[]; rules: Rule[] };
export type Robots = { groups: Group[]; sitemaps: string[] };

/** What crawlers read of the file at least; most read no more. */
const LONGEST = 500 * 1024;
/** One spelling of an address: signs outside ASCII and `%xx` are the same whichever way they are written. */
const spelled = (path: string) => path.replace(/[^\x21-\x7e]+/gu, (signs) => encodeURIComponent(signs.toWellFormed())).replace(/%[\da-f]{2}/gi, (code) => code.toUpperCase());

export function parseRobots(text: string): Robots {
  const robots: Robots = { groups: [], sitemaps: [] };
  let naming = false;
  for (const line of text.slice(0, LONGEST).split(/\r\n?|\n/)) {
    const said = line.split("#", 1)[0];
    const colon = said.indexOf(":");
    if (colon < 0) continue;
    const [name, value] = [said.slice(0, colon).trim().toLowerCase(), said.slice(colon + 1).trim()];
    if (name === "sitemap" && value) robots.sitemaps.push(value);
    if (name === "user-agent") {
      const agent = /^(?:\*|[\w-]+)/.exec(value)?.[0].toLowerCase();
      // Names that follow each other share the rules below them.
      if (!naming) robots.groups.push({ agents: [], rules: [] });
      naming = true;
      if (agent) robots.groups.at(-1)!.agents.push(agent);
    } else if (name === "allow" || name === "disallow") {
      naming = false;
      // An empty rule rules nothing; one before the first name belongs to nobody.
      if (value) robots.groups.at(-1)?.rules.push({ allow: name === "allow", path: spelled(value) });
    }
  }
  return robots;
}

/** `*` is any signs and a last `$` the end. Each part is taken where it stands first, so nothing is tried twice. */
function fits(pattern: string, path: string): boolean {
  const ends = pattern.endsWith("$");
  const [first, ...rest] = (ends ? pattern.slice(0, -1) : pattern).split("*");
  if (!path.startsWith(first)) return false;
  let at = first.length;
  if (!rest.length) return !ends || at === path.length;
  const last = ends ? rest.pop()! : "";
  for (const part of rest) {
    const found = path.indexOf(part, at);
    if (found < 0) return false;
    at = found + part.length;
  }
  return path.length - last.length >= at && path.endsWith(last);
}

export type Access = { allowed: boolean; /** The bot has a group of its own, so it does not read `*`. */ own: boolean; /** The line that decides. */ rule: string | null };

/** Whether a bot may read a path. `path` is the path with its query. */
export function accessOf({ groups }: Robots, token: string, path: string): Access {
  const named = groups.filter(({ agents }) => agents.includes(token.toLowerCase()));
  const rules = (named.length ? named : groups.filter(({ agents }) => agents.includes("*"))).flatMap((group) => group.rules);
  const wanted = spelled(path);
  let best: Rule | null = null;
  // The longest rule wins, and of two as long the one that allows.
  for (const rule of rules) if ((!best || rule.path.length > best.path.length || (rule.path.length === best.path.length && rule.allow)) && fits(rule.path, wanted)) best = rule;
  return { allowed: best?.allow ?? true, own: named.length > 0, rule: best && `${best.allow ? "Allow" : "Disallow"}: ${best.path}` };
}

/** What an answer in place of the file means: a crawler that gets an error stops, one that gets "not found" reads everything. */
export const robotsState = (status: number | null, text: string): "read" | "none" | "stops" | "html" =>
  status === null || status === 429 || status >= 500 ? "stops" : status >= 400 ? "none" : /^\s*<(?:!doctype|html|head|body)\b/i.test(text) ? "html" : "read";
