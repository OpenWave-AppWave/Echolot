import { gunzipSync, gzipSync } from "node:zlib";
import type { Received } from "./http";
import { LIMITS } from "./http";

/** What stands in place of a name. */
const SOMEBODY = "…";
/** Shorter ones stand in ordinary words too often. */
const SHORTEST_NAME = 3;
const escaped = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/** Every value with these keys gone, wherever it stands, and the full name of who wrote an item gone from the texts of that item. */
function without(value: unknown, keys: string[], said: RegExp | null): unknown {
  if (typeof value === "string") return said ? value.replace(said, SOMEBODY) : value;
  if (Array.isArray(value)) return value.map((one) => without(one, keys, said));
  if (!value || typeof value !== "object") return value;
  const name = "profile_name" in value && typeof value.profile_name === "string" ? value.profile_name.trim() : "";
  const its = name.length >= SHORTEST_NAME ? new RegExp(`(?<![\\p{L}\\p{N}])${escaped(name)}(?![\\p{L}\\p{N}])`, "giu") : said;
  return Object.fromEntries(Object.entries(value).flatMap(([key, one]) => (keys.includes(key) ? [] : [[key, without(one, keys, its)]])));
}

/** An answer as it may be stored. Undefined: it cannot be read, so nobody knows whom it names and nothing of it is kept. */
export function withoutPeople({ packed }: Pick<Received, "packed" | "bytes">, keys: string[]): Pick<Received, "packed" | "bytes"> | undefined {
  try {
    const text = JSON.stringify(without(JSON.parse(gunzipSync(packed, { maxOutputLength: LIMITS.unpacked }).toString("utf8")), keys, null));
    return { packed: gzipSync(text), bytes: Buffer.byteLength(text) };
  } catch {
    return undefined;
  }
}
