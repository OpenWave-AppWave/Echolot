import { describe, expect, it } from "vitest";
import { pageOf } from "@/lib/own-address";
import type { PlaceSeen } from "@/platform/db/schema";
import { isPlainPaid } from "@/platform/db/places";
import { isNamed } from "./steps";
import { after, linksToUs } from "./verdict";

const own = [{ host: "kowalski.example", basePath: "" }];
const links = (html: string) => linksToUs(html, "https://portal.example/lista", own);

describe("[N.3] a link on a page", () => {
  it("is found with its kind, whatever the spelling of the address", () => {
    expect(links('<a class=x HREF="http://WWW.kowalski.example/oferta?utm_source=p">my</a>')).toEqual([{ to: "http://www.kowalski.example/oferta?utm_source=p", kinds: [] }]);
    expect(links('<a rel="noopener NoFollow ugc" href=//kowalski.example/>my</a>')[0].kinds).toEqual(["nofollow", "ugc"]);
    expect(links("<a href='https://kowalski.example' rel='sponsored'>my</a>")[0].kinds).toEqual(["sponsored"]);
  });
  it("of two the one that search engines follow counts", () => {
    expect(links('<a rel=nofollow href="https://kowalski.example/a">1</a><a href="https://kowalski.example/b">2</a>')[0]).toEqual({ to: "https://kowalski.example/b", kinds: [] });
  });
  it("in a comment, as plain text or to a similar name is none", () => {
    expect(links('<!-- <a href="https://kowalski.example">stary</a> --> https://kowalski.example <a href="https://niekowalski.example">x</a><a href="https://kowalski.example.zly.example">y</a>')).toEqual([]);
  });
});

it("a stranger's page of any size is read for the name in no time", () => {
  const brands = Array.from({ length: 50 }, (_, i) => `Serwis Kowalski ${i}`);
  const from = performance.now();
  const link = `https://kowalski.example/?${Array.from({ length: 200 }, (_, i) => `utm_a${i}=1`).join("&")}`;
  for (let i = 0; i < 1000; i++) pageOf(`${link}&p=${i}`);
  expect(isNamed("\uFDFA".repeat(1_600_000), own, brands)).toBe(false);
  expect(performance.now() - from).toBeLessThan(5000);
  expect(isNamed(`Polecamy Serwis Kowalski 7. ${", ".repeat(1_000_000)}`, own, brands)).toBe(true);
});

const at = new Date("2026-12-10T05:00:00Z");
const week = new Date("2026-12-17T05:00:00Z");
const link: PlaceSeen = { url: "u", outcome: "link", to: "t", kinds: [] };
const none: PlaceSeen = { url: "u", outcome: "no_link", names: true };
const unread: PlaceSeen = { url: "u", outcome: "unread", why: "robots_refused" };

describe("[N.3] the state after a look", () => {
  it("our own page that answers 404 takes no link away", () => {
    expect(after({ state: "linked", missedAt: at }, [{ ...link, outcome: "dead_link" }], week)).toEqual({ state: "linked", missedAt: null });
  });
  it("turns to 'there is a link' by itself, whatever a person said before", () => {
    for (const state of ["todo", "sent", "gone", "dropped"] as const) expect(after({ state, missedAt: null }, [none, link], at)).toEqual({ state: "linked", missedAt: null });
  });
  it("turns to 'the link is gone' at the second look without it, or at once with the page", () => {
    const first = after({ state: "linked", missedAt: null }, [none], at);
    expect(first).toEqual({ state: "linked", missedAt: at });
    expect(after(first, [none], new Date(at.getTime() + 60_000))).toEqual(first);
    expect(after(first, [none], week)).toEqual({ state: "gone", missedAt: null });
    expect(after({ state: "linked", missedAt: null }, [{ url: "u", outcome: "missing" }], at).state).toBe("gone");
    expect(after(first, [link], week)).toEqual({ state: "linked", missedAt: null });
  });
  it("does not change when nobody could look, and nothing is gone where nothing was", () => {
    expect(after({ state: "linked", missedAt: at }, [unread], week)).toEqual({ state: "linked", missedAt: at });
    expect(after({ state: "linked", missedAt: at }, [none, unread], week)).toEqual({ state: "linked", missedAt: at });
    // Of several pages only the one that had the link can lose it.
    const other = { ...none, url: "other" };
    expect(after({ state: "linked", missedAt: at }, [other], week, "u")).toEqual({ state: "linked", missedAt: at });
    expect(after({ state: "linked", missedAt: at }, [none, { ...unread, url: "other" }], week, "u").state).toBe("gone");
    expect(after({ state: "sent", missedAt: null }, [none], week)).toEqual({ state: "sent", missedAt: null });
  });
});

it("[N.5] a paid link that does not say so is a finding; one with `sponsored` or `nofollow`, or a place without a link, is not", () => {
  const place = (more: object = {}) => ({ isPaid: true, state: "linked" as const, checked: { at: "2026-12-10T05:00:00Z", pages: [link] }, ...more });
  expect(isPlainPaid(place())).toBe(true);
  expect(isPlainPaid(place({ checked: { at: "2026-12-10T05:00:00Z", pages: [{ ...link, kinds: ["sponsored"] }] } }))).toBe(false);
  expect(isPlainPaid(place({ checked: { at: "2026-12-10T05:00:00Z", pages: [{ ...link, kinds: ["nofollow"] }] } }))).toBe(false);
  expect(isPlainPaid(place({ isPaid: false }))).toBe(false);
  expect(isPlainPaid(place({ state: "sent", checked: { at: "2026-12-10T05:00:00Z", pages: [none] } }))).toBe(false);
});
