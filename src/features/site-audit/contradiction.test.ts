import { describe, expect, it } from "vitest";
import type { Check } from "./checks";
import { inBingSince, nearest, type Seen, type Sighting, unlessSeen } from "./contradiction";

const day = 86_400_000;
const from = new Date("2026-12-10T10:00:00Z");
const until = new Date("2026-12-10T11:00:00Z");
const at = (days: number) => new Date(from.getTime() + days * day);
const seen = (...all: Sighting[]): Seen => ({ host: "wzor.example", from, until, all });
const check = (code: string, more: Partial<Check<string>> = {}): Check<string> => ({ code, state: "wrong", strength: "strong", details: {}, routes: [], rawId: "raw", ...more });
const home = "https://wzor.example/";
const after = (code: string, sign: Sighting, more: Partial<Check<string>> = {}) => unlessSeen(check(code, more), seen(sign));

describe("[U.2] a finding does not stand against a stored reading that shows the opposite", () => {
  it.each<Sighting["store"]>(["positions", "search_console", "inspection", "ai_answers"])("indexing is not denied next to %s", (store) => {
    const one = after("google_missing", { store, at: at(-3), url: home });
    expect(one).toMatchObject({ state: "unknown", details: { misread: 1, contradicted: [`${store}|${at(-3).toISOString()}|${home}`] } });
  });
  it("is left alone by another engine, by a sign of other days, and where nothing was found", () => {
    for (const sign of [{ store: "bing", at: at(0), url: home }, { store: "bots", at: at(0), url: home, bot: "Googlebot" }, { store: "search_console", at: at(-29), url: home }, { store: "positions", at: at(3), url: home }, { store: "positions", at: at(0), url: home, maps: true }] satisfies Sighting[]) expect(after("google_missing", sign).state).toBe("wrong");
    expect(unlessSeen(check("google_missing", { state: "good" }), seen({ store: "positions", at: at(0), url: home })).state).toBe("good");
    expect(unlessSeen(check("google_missing"), null).state).toBe("wrong");
  });
  it("what the app saw on the website itself is overruled only by what came later", () => {
    const visit = (days: number): Sighting => ({ store: "bots", at: at(days), url: "https://wzor.example/x", kind: "page", bot: "GPTBot" });
    expect(after("page_status", visit(-1), { routes: ["/x"] }).state).toBe("wrong");
    expect(after("page_status", visit(1), { routes: ["/x"] }).state).toBe("unknown");
    expect(after("page_status", visit(3), { routes: ["/x"] }).state).toBe("wrong");
    // The others are as broken as before.
    expect(after("page_status", visit(1), { routes: ["/x", "/y"] })).toMatchObject({ state: "wrong", routes: ["/y"] });
    expect(after("bot_refused", visit(1), { details: { bots: ["GPTBot"] } }).state).toBe("unknown");
    expect(after("bot_refused", visit(1), { details: { bots: ["ClaudeBot"] } }).state).toBe("wrong");
    expect(after("noindex", { store: "inspection", at: at(1), crawled: at(-1), url: home }, { routes: ["/"] }).state).toBe("wrong");
    expect(after("noindex", { store: "inspection", at: at(1), crawled: at(1), url: home }, { routes: ["/"] }).state).toBe("unknown");
    expect(after("sitemap_missing", { store: "sitemap_read", at: at(1) }).state).toBe("unknown");
    expect(unlessSeen(check("page_status", { routes: ["/x"] }), { ...seen(visit(1)), until: null }).state).toBe("wrong");
  });
  it("[W2.6] a refusal of a borrowed name is set aside bot by bot by a page the real one got around those days", () => {
    const visit = (days: number, more: Partial<Sighting> = {}): Sighting => ({ store: "bots", at: at(days), url: "https://wzor.example/x", kind: "page", bot: "GPTBot", ...more });
    const refused = (sign: Sighting, ...bots: string[]) => after("bot_refused", sign, { details: { bots } });
    expect(refused(visit(-6), "GPTBot")).toMatchObject({ state: "unknown", details: { bots: ["GPTBot"], contradicted: [expect.stringContaining("bots|")] } });
    expect(refused(visit(-6), "GPTBot", "ClaudeBot")).toMatchObject({ state: "wrong", details: { bots: ["ClaudeBot"], contradicted: [expect.stringContaining("bots|")] } });
    for (const sign of [visit(-8), visit(3), visit(0, { kind: "robots" })]) expect(refused(sign, "GPTBot").state).toBe("wrong");
  });
  it("says the reading was wrong only for a sign of its own days, not for one that came later", () => {
    const visit: Sighting = { store: "bots", at: at(1), url: "https://wzor.example/x", kind: "page", bot: "GPTBot" };
    expect(after("bot_refused", visit, { details: { bots: ["GPTBot"] } }).details).not.toHaveProperty("misread");
    expect(after("page_status", visit, { routes: ["/x"] }).details).not.toHaveProperty("misread");
  });
  it("a listing and a page about the firm are not denied next to a sign of them", () => {
    expect(after("listing_missing", { store: "positions", at: at(0), maps: true, rank: 2, url: home }).state).toBe("unknown");
    expect(after("listing_missing", { store: "positions", at: at(0), inPack: true }).state).toBe("unknown");
    expect(after("listing_missing", { store: "positions", at: at(0), rank: 2, url: home }).state).toBe("wrong");
    const missing = { details: { pagesMissing: ["about", "contact"] } };
    expect(after("about_contact", { store: "search_console", at: at(0), url: "https://wzor.example/o-nas" }, missing)).toMatchObject({ state: "wrong", details: { pagesMissing: ["contact"] } });
    expect(after("about_contact", { store: "search_console", at: at(0), url: "https://wzor.example/kontakt" }, { details: { pagesMissing: ["contact"] } }).state).toBe("unknown");
  });
  it("the daily reading of a phrase nearest to the run speaks for it", () => {
    const reading = (days: number, rank: number | null): Sighting => ({ store: "positions", at: at(days), phrase: "Naprawa Ekspresów", rank });
    expect(nearest(seen(reading(-5, 2), reading(1, null)), "naprawa ekspresów")?.rank).toBeNull();
    expect(nearest(seen(reading(-40, 2)), "naprawa ekspresów")).toBeNull();
    expect(nearest(seen(reading(0, 2)), "inna fraza")).toBeNull();
  });
  it("Bing is answered only by Bing, since it said it", () => {
    const all = seen({ store: "bing", at: at(1), url: "https://wzor.example/a" }, { store: "bots", at: at(1), url: "https://wzor.example/b", bot: "bingbot" }, { store: "search_console", at: at(1), url: "https://wzor.example/c" });
    expect(["/a", "/b", "/c"].map((address) => inBingSince(all, address, at(0)).length)).toEqual([1, 1, 0]);
    expect(inBingSince(all, "/a", at(2))).toEqual([]);
  });
});
