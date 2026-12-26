import { describe, expect, it } from "vitest";
import type { LocalBusiness } from "@/platform/db/answer-kinds";
import { figure, type Judged } from "./figures";
import { competing } from "./judged";

const US = { own: [{ host: "kowalski.example", basePath: "" }], names: { names: ["Serwis Kowalski"], context: [], notUs: [] }, rivals: [] };
const NOWAK = { id: "nowak", name: "Serwis Nowak", host: "serwis-nowak.example" };
const answer = (questionId: string, list: string[], more: Partial<Judged> = {}): Judged => ({
  questionId, position: 1, basket: "buying", platform: "chatgpt", repetition: 1, basis: "searched", rivals: [], verdicts: [], titles: [],
  outcome: { standing: "absent", described: false, recommended: false, first: false, place: null, cited: false, found: false, list, matches: [] }, ...more,
});
const names = (answers: Judged[], us: Parameters<typeof competing>[0] = US, cards: LocalBusiness[] = []) => competing(us, answers, cards).rivals.map(({ name }) => name);

describe("[U.4] a competitor is chosen or recommended in two buying questions", () => {
  it("one question, however often it is asked, proves nobody", () => {
    expect(names([answer("a", ["Ekspres Plus"]), answer("a", ["Ekspres Plus"], { repetition: 2 })])).toEqual([]);
    expect(names([answer("a", ["Ekspres Plus"]), answer("b", ["Ekspres Plus"], { basket: "informational" })])).toEqual([]);
  });
  it("two different questions prove a firm, and the share counts it in every answer that recommends it", () => {
    const { rivals, answers } = competing(US, [answer("a", ["Ekspres Plus", "Kawa Serwis"]), answer("b", ["EKSPRES PLUS"]), answer("c", [])], []);
    expect(rivals.map(({ name }) => name)).toEqual(["Ekspres Plus"]);
    expect(answers.map((one) => one.rivals.length)).toEqual([1, 1, 0]);
    expect(figure("share_of_voice", answers, "searched")).toEqual({ hits: 0, of: 2 });
  });
  it("our own name, our address and a card that leads to us are not competitors", () => {
    const ours = ["Serwis Kowalski", "Serwisu Kowalskiego", "kowalski.example", "Naprawa u Jana"];
    expect(names([answer("a", ours), answer("b", ours)], US, [{ title: "Naprawa u Jana", url: "https://www.kowalski.example/", rating: null, votes: null }])).toEqual([]);
  });
  it("portals are not competitors", () => {
    const portals = ["Oferteo", "Panorama Firm", "fixly.pl", "Google Maps", "Mapy Google"];
    expect(names([answer("a", portals), answer("b", portals)])).toEqual([]);
  });
  it("a chosen firm counts without any answer, and only once under its other names", () => {
    const chosen = { ...US, rivals: [NOWAK] };
    expect(names([], chosen)).toEqual(["Serwis Nowak"]);
    const other = ["Serwisu Nowak", "serwis-nowak.example"];
    expect(names([answer("a", other), answer("b", other)], chosen)).toEqual(["Serwis Nowak"]);
    // Google may know it by its address alone.
    expect(names([answer("a", ["Serwis Nowak"]), answer("b", ["Serwis Nowak"])], { ...US, rivals: [{ ...NOWAK, name: "serwis-nowak.example" }] })).toEqual(["serwis-nowak.example"]);
  });
});
