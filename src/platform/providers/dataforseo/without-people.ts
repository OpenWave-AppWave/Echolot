import { gunzipSync, gzipSync } from "node:zlib";
import type { Received } from "./http";
import { LIMITS } from "./http";

/** What stands in place of a name. */
const SOMEBODY = "…";
/** Shorter ones stand in ordinary words too often. */
const SHORTEST_NAME = 3;
const escaped = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/** The full name, however it is spaced; and each part of it, for the owner's answer, which greets by one: "Dear John", "Pani Anno". Only with a capital letter, so that an ordinary word stays. */
const namesOf = (name: string) => {
  const parts = name.split(/\s+/u);
  const alone = parts.flatMap((part) => part.split("-")).filter((part) => part.length >= SHORTEST_NAME && /^\p{L}/u.test(part)).map((part) => `${escaped(part[0].toUpperCase())}(?i:${escaped(part.length > 3 ? part.slice(1, -1) : part.slice(1))}\\p{L}{0,3})`);
  return { whole: new RegExp(`(?<![\\p{L}\\p{N}])${parts.map(escaped).join("\\s+")}(?![\\p{L}\\p{N}])`, "giu"), parts: alone.length ? new RegExp(`(?<![\\p{L}\\p{N}])(?:${alone.join("|")})(?![\\p{L}\\p{N}])`, "gu") : null };
};
type Names = ReturnType<typeof namesOf>;

/** Every value with these keys gone, wherever it stands, and the name of who wrote an item gone from the texts of that item. */
function without(value: unknown, keys: string[], said: Names | null, isAnswer = false): unknown {
  if (typeof value === "string") {
    const text = said ? value.replace(said.whole, SOMEBODY) : value;
    return isAnswer && said?.parts ? text.replace(said.parts, SOMEBODY) : text;
  }
  if (Array.isArray(value)) return value.map((one) => without(one, keys, said, isAnswer));
  if (!value || typeof value !== "object") return value;
  const name = "profile_name" in value && typeof value.profile_name === "string" ? value.profile_name.trim() : "";
  const its = name.length >= SHORTEST_NAME ? namesOf(name) : said;
  return Object.fromEntries(Object.entries(value).flatMap(([key, one]) => (keys.includes(key) ? [] : [[key, without(one, keys, its, key.endsWith("owner_answer"))]])));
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
