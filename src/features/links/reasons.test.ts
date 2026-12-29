import { describe, expect, it } from "vitest";
import type { PlaceReason, PlaceSeen } from "@/platform/db/schema";
import { chosen, kept, type Material, MOST, pagesToSee, type Place, placesIn, standing } from "./reasons";

const at = "2026-12-01T10:00:00.000Z";
const material = (more: Partial<Material> = {}): Material => ({
  own: [{ host: "kowalski.example", basePath: "" }], notPlaces: ["rywal.example", "kowalski-ogrody.example"], cited: [], asked: 40, citedAt: at, rivals: [], rivalsAt: at, press: [], mentions: [], mentionsAt: at, broken: [], brokenAt: at, ...more,
});
const cited = (host: string, answers: number, type: Material["cited"][number]["type"] = "ranking") => ({ host, type, answers, urls: [`https://${host}/lista`] });
const codes = (found: Map<string, PlaceReason[]>) => Object.fromEntries([...found].map(([host, reasons]) => [host, reasons.map(({ code }) => code)]));

describe("[N.2] a place where the firm should be", () => {
  it("is never a competitor, our own website, a firm that looks like ours, a search engine or an assistant", () => {
    const hosts = ["rywal.example", "blog.rywal.example", "kowalski.example", "sklep.kowalski.example", "kowalski-ogrody.example", "google.com", "maps.google.com", "www.bing.com", "chatgpt.com", "portal.example"];
    expect(codes(placesIn(material({ cited: hosts.map((host) => cited(host, 3)) })))).toEqual({ "portal.example": ["cited"] });
  });

  it("is one row for one website with every reason, the strongest first", () => {
    const found = placesIn(material({
      cited: [cited("portal.example", 5)], rivals: [{ host: "portal.example", firms: 2 }], press: [{ host: "portal.example", url: "https://portal.example/a", title: "Dwie firmy", firms: 2, at }],
      mentions: [{ url: "https://www.portal.example/o-nas", title: "O firmie" }], broken: [{ url: "https://portal.example/b", to: "https://kowalski.example/stara" }],
    }));
    expect(codes(found)).toEqual({ "portal.example": ["dead", "mention", "cited", "press", "rivals"] });
  });

  it("takes in firms: a source whose kind nobody knows, a portfolio and a website of a single competitor give no reason", () => {
    expect(codes(placesIn(material({ cited: [cited("nieznany.example", 9, null), cited("portfolio.example", 9, "portfolio")], rivals: [{ host: "jeden.example", firms: 1 }], press: [{ host: "gazeta.example", url: "https://gazeta.example/a", title: null, firms: 1, at }] })))).toEqual({});
  });

  it("a link of somebody else to somebody else is no dead address of ours", () => {
    expect(codes(placesIn(material({ broken: [{ url: "https://portal.example/b", to: "https://inny.example/stara" }] })))).toEqual({});
  });

  it("what this measurement did not read keeps its reason, and what it read anew replaces it", () => {
    const [old, dead]: PlaceReason[] = [{ code: "cited", urls: [], answers: 2, of: 40, type: "ranking", at }, { code: "dead", pages: [{ url: "https://portal.example/b", to: "https://kowalski.example/stara" }], at }];
    expect(kept([dead, old], [{ ...old, answers: 7 } as PlaceReason], ["dead"])).toMatchObject([{ code: "dead" }, { code: "cited", answers: 7 }]);
    expect(kept([dead, old], [], [])).toEqual([]);
  });
});

const place = (host: string, reasons: PlaceReason[], more: Partial<Place> = {}): Place => ({ host, reasons, state: "todo", isPaid: false, checked: null, ...more });
const inAnswers = (answers: number): PlaceReason => ({ code: "cited", urls: ["https://portal.example/lista"], answers, of: 40, type: "ranking", at });
const mention: PlaceReason = { code: "mention", pages: [{ url: "https://gazeta.example/a", title: "Kawa" }], at };
const dead: PlaceReason = { code: "dead", pages: [{ url: "https://poradnik.example/a", to: "https://kowalski.example/stara" }], at };
const seen = (...pages: PlaceSeen[]) => ({ at, pages });

describe("[N.2] the list", () => {
  it("shows a mention and a dead link only after our own visit saw them", () => {
    expect(standing(place("gazeta.example", [mention]))).toEqual([]);
    expect(standing(place("gazeta.example", [mention], { checked: seen({ url: "https://gazeta.example/a", outcome: "unread", why: "robots_refused" }) }))).toEqual([]);
    expect(standing(place("gazeta.example", [mention], { checked: seen({ url: "https://gazeta.example/a", outcome: "no_link", names: false }) }))).toEqual([]);
    expect(standing(place("gazeta.example", [mention], { checked: seen({ url: "https://gazeta.example/a", outcome: "no_link", names: true }) }))).toEqual([mention]);
    // Our address works again, so the link does what it should.
    expect(standing(place("poradnik.example", [dead], { checked: seen({ url: "https://poradnik.example/a", outcome: "link", to: "https://kowalski.example/stara", kinds: [] }) }))).toEqual([]);
    expect(standing(place("poradnik.example", [dead], { checked: seen({ url: "https://poradnik.example/a", outcome: "dead_link", to: "https://kowalski.example/stara", kinds: [] }) }))).toEqual([dead]);
  });

  it("does not say that a website links to competitors only once it links to us", () => {
    const rivals: PlaceReason = { code: "rivals", firms: 2, at };
    expect(standing(place("portal.example", [rivals]))).toEqual([rivals]);
    expect(standing(place("portal.example", [rivals], { state: "linked" }))).toEqual([]);
  });

  it("holds twenty open places, the strongest first, and says how many wait", () => {
    const many = Array.from({ length: 25 }, (_, i) => place(`p${String(i).padStart(2, "0")}.example`, [inAnswers(i + 1)]));
    const { open, waiting } = chosen([...many, place("poradnik.example", [dead], { checked: seen({ url: "https://poradnik.example/a", outcome: "dead_link", to: "https://kowalski.example/stara", kinds: [] }) })]);
    expect([open.length, waiting]).toEqual([MOST, 6]);
    expect(open.slice(0, 3).map(({ host }) => host)).toEqual(["poradnik.example", "p24.example", "p23.example"]);
  });

  it("keeps what somebody took up, whatever the reasons say now", () => {
    const { open, taken } = chosen([place("a.example", [], { state: "sent" }), place("b.example", [], { state: "gone" }), place("c.example", [inAnswers(3)], { state: "dropped" }), place("d.example", [])]);
    expect(open).toEqual([]);
    expect(taken.map(({ host }) => host)).toEqual(["b.example", "a.example", "c.example"]);
  });
});

it("[N.3] the page a person named is looked at first, then the evidence, three pages at most", () => {
  const reasons: PlaceReason[] = [{ code: "cited", urls: ["https://portal.example/1", "https://portal.example/2/", "https://portal.example/2"], answers: 3, of: 9, type: "ranking", at }, { code: "rivals", firms: 3, at }];
  expect(pagesToSee({ reasons, pageUrl: "https://portal.example/nasza", checked: null })).toEqual(["https://portal.example/nasza", "https://portal.example/1", "https://portal.example/2/"]);
  expect(pagesToSee({ reasons: [{ code: "rivals", firms: 3, at }], pageUrl: null, checked: null })).toEqual([]);
  // A page that had the link is watched when no reason is left.
  expect(pagesToSee({ reasons: [], pageUrl: null, checked: { at, pages: [], linkAt: "https://portal.example/firmy" } })).toEqual(["https://portal.example/firmy"]);
  expect(pagesToSee({ reasons, pageUrl: null, checked: { at, pages: [], linkAt: "https://www.portal.example/1/" } })[0]).toBe("https://www.portal.example/1/");
});
