import type { HitKind } from "@/platform/db/schema";

// What stays of an address and of a bot's name. It runs in the browser and again on the server, so cleaning twice gives the
// same. Every pattern costs linear time: the text is a stranger's.

const LONGEST_PATH = 1000;
const LONGEST_AGENT = 512;

/** Without the query (only `utm_source` stays), e-mail addresses and long codes, which may open something. Null: not an address of a page. */
export function cleanPath(target: string): string | null {
  const path = target.replace(/^https?:\/\/[^/?#]*/i, "") || "/";
  if (!path.startsWith("/")) return null;
  // nginx and Apache write a byte outside ASCII as \xC5.
  const url = URL.parse(`https://x${path.replace(/\\x([\da-f]{2})/gi, "%$1")}`);
  if (!url) return null;
  const source = url.searchParams.get("utm_source");
  const clean = url.pathname
    .replace(/%[\da-f]{2}/gi, (byte) => byte.toUpperCase())
    .split("/")
    .map((part) => (/[^@]@[^@]*\.[a-z]{2}/i.test(part.replaceAll("%40", "@")) ? "[email]" : part.replace(/[\da-f]{32,}/gi, "[code]")))
    .join("/")
    .slice(0, LONGEST_PATH);
  return source && /^[\w.-]{1,64}$/.test(source) ? `${clean}?utm_source=${source}` : clean;
}

export const cleanAgent = (agent: string) =>
  agent
    .replace(/[\p{Cc}\p{Cf}]/gu, " ")
    .toWellFormed()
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
