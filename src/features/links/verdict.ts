import { isOwn, type Own } from "@/lib/own-address";
import { linksIn } from "@/lib/html";
import type { LinkKind, PlaceSeen, PlaceState } from "@/platform/db/schema";
import { LINK_KINDS } from "@/platform/db/schema";

// Whether a page links to us, and what that makes of a place.

/** Without what the page only keeps in a comment. */
function shown(html: string) {
  let [text, from] = ["", 0];
  for (let start = html.indexOf("<!--"); start >= 0; start = html.indexOf("<!--", from)) {
    text += html.slice(from, start);
    const end = html.indexOf("-->", start);
    if (end < 0) return text;
    from = end + 3;
  }
  return text + html.slice(from);
}

/** The links of a page that lead to us, those that search engines follow first. */
export function linksToUs(html: string, address: string, own: Own): { to: string; kinds: LinkKind[] }[] {
  return [...linksIn(shown(html), address)]
    .filter(({ url }) => isOwn(url.href, own))
    .map(({ url, rel }) => ({ to: url.href, kinds: LINK_KINDS.filter((kind) => rel.includes(kind)) }))
    .sort((a, b) => a.kinds.length - b.kinds.length);
}

/** Two readable visits without the link lie at least so far apart before it counts as gone: a page may show half of itself once. */
const APART = 20 * 3_600_000;

export type Standing = { state: PlaceState; missedAt: Date | null };
/** What the visits make of the state. Only they say "there is a link" or "the link is gone"; what nobody could read changes nothing. `linkAt`: the page that had it, which alone can lose it. */
export function after({ state, missedAt }: Standing, pages: PlaceSeen[], at: Date, linkAt?: string | null): Standing {
  if (pages.some(({ outcome }) => outcome === "link")) return { state: "linked", missedAt: null };
  // Somebody's refusal stays, and nothing is gone where nothing was.
  if (state !== "linked") return { state, missedAt: null };
  const held = linkAt ? pages.filter(({ url }) => url === linkAt) : pages;
  if (!held.length || held.some(({ outcome }) => outcome === "unread")) return { state, missedAt };
  // The link is there; that our own page does not answer is another matter.
  if (held.some(({ outcome }) => outcome === "dead_link")) return { state, missedAt: null };
  // A page that is gone takes its link with it.
  if (held.every(({ outcome }) => outcome === "missing")) return { state: "gone", missedAt: null };
  return missedAt && at.getTime() - missedAt.getTime() >= APART ? { state: "gone", missedAt: null } : { state, missedAt: missedAt ?? at };
}
