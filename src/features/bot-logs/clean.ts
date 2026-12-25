import type { HitKind } from "@/platform/db/schema";

// What stays of an address and of a bot's name. It runs in the browser and again on the server, so cleaning twice gives the
// same. Every pattern costs linear time: the text is a stranger's.

const LONGEST_PATH = 1000;
const LONGEST_AGENT = 512;

const isMixed = (word: string) => word.length >= 20 && /\d/.test(word) && /[a-z]/i.test(word);
/** A word as addresses are written: "KSeF", "iPhone", "128GB", "Faktury", "2026". */
const isWord = (word: string) => /^(?:[A-Z]?[a-z]*|[A-Z]+|\d+[A-Za-z]{0,3}|[A-Za-z\d]{1,6})$/.test(word);
/** Masks what may open something or name a person: an e-mail address, a long hex code, a UUID, a JWT, or a part that is no words but signs. */
function cleanPart(part: string): string {
  // Also encoded twice: %2540.
  if (/[^@]@[^@]*\.[a-z]{2}/i.test(part.replace(/%(?:25)*40/g, "@"))) return "[email]";
  const known = part.replace(/[\da-f]{32,}|[\da-f]{8}(?:-[\da-f]{4}){3}-[\da-f]{12}/gi, "[code]").replace(/(?<![\w-])eyJ[\w-]+\.[\w.-]+/g, "[code]");
  const end = /\.[a-z][a-z\d]{1,4}$/i.exec(known)?.[0] ?? "";
  // A letter outside ASCII is encoded, and stands between words like the signs that join them.
  const words = known.slice(0, known.length - end.length).replace(/(?:%[\dA-F]{2})+|[_.+,~]/g, "-");
  const isCode = words.split("-").some(isMixed) || (isMixed(words) && /[a-z\d][A-Z]/.test(words) && !words.split("-").every(isWord));
  return isCode ? `[code]${end}` : known;
}

/** Without the query (only `utm_source` stays), what follows ";" (a session), e-mail addresses and codes. Null: not an address of a page. */
export function cleanPath(target: string): string | null {
  const path = target.replace(/^https?:\/\/[^/?#]*/i, "") || "/";
  if (!path.startsWith("/")) return null;
  // nginx and Apache write a byte outside ASCII as \xC5.
  const url = URL.parse(`https://x${path.replace(/\\x([\da-f]{2})/gi, "%$1")}`);
  if (!url) return null;
  const source = url.searchParams.get("utm_source");
  const clean = url.pathname
    .replace(/%[\da-f]{2}/gi, (byte) => byte.toUpperCase())
    .split(/;|%3B/)[0]
    .split("/")
    .map(cleanPart)
    .join("/")
    .slice(0, LONGEST_PATH);
  return source && /^[\w.-]{1,64}$/.test(source) ? `${clean}?utm_source=${source}` : clean;
}

export const cleanAgent = (agent: string) =>
  agent
    .replace(/[\p{Cc}\p{Cf}]/gu, " ")
    .slice(0, LONGEST_AGENT)
    .toWellFormed();

const FILE = /\.(?:m?js|css|map|json|xml|txt|webmanifest|png|jpe?g|gif|svg|webp|avif|ico|bmp|woff2?|ttf|otf|eot|mp[34]|webm|ogg|zip|gz|pdf)$/i;
export function kindOf(path: string): HitKind {
  const [address] = path.split("?");
  if (address === "/robots.txt") return "robots";
  if (/^\/llms(?:-full)?\.txt$/.test(address)) return "llms";
  if (/\.mdx?$/i.test(address)) return "markdown";
  return address.startsWith("/_next/") || FILE.test(address) ? "file" : "page";
}
