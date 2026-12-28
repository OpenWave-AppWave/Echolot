import { describe, expect, it } from "vitest";
import { holdsPerson, isQuestion, names, questionKey } from "@/lib/phrases";
import { isPersonal, pastedQuestions, stillAsks } from "./bank";
import { type Candidate, compose } from "./compose";
import { demandOf } from "@/platform/db/question-kinds";
import { basePhrases, current, demandFor, mainPhrases, phrasesToAsk } from "./demand";
import { fromPatterns } from "./patterns";
import { brokenRules, type Firm, type SetQuestion } from "./rules";
import { type Material, wordedCandidates } from "./wording";
import { asksPrice, subjectOf } from "./words";

const FIRM: Firm = { brands: ["Serwis Kowalski", "Kowalski"], services: ["naprawa ekspresu", "przegląd ekspresu"], competitors: ["Rywal"], language: "pl" };
const made = ({ brands, ...firm }: Firm = FIRM, city: string | null = "Kraków"): Candidate[] => fromPatterns({ ...firm, brand: brands[0], city }).map((one) => ({ ...one, source: "profile", sourceText: one.service ?? brands[0] }));
const shares = (set: SetQuestion[]) => ["brand", "buying", "informational"].map((basket) => set.filter((one) => one.basket === basket).length);

describe("[W3.6] the set", () => {
  it.each(["pl", "en", "de"])("made of patterns alone keeps every rule in %s", (language) => {
    const firm = { ...FIRM, language };
    const set = compose(made(firm), firm);
    expect(brokenRules(set, firm)).toEqual([]);
    expect(shares(set)).toEqual([5, 8, 5]);
  });
  it.each([1, 4, 12, 16])("keeps them for %i services, and names those that have no question", (many) => {
    const firm = { ...FIRM, services: Array.from({ length: many }, (_, i) => `usługa ${"abcdefghijklmnop"[i].repeat(5)}`) };
    const broken = brokenRules(compose(made(firm), firm), firm);
    expect(broken.filter(({ stops }) => stops)).toEqual([]);
    expect(new Set(broken.map(({ rule }) => rule))).toEqual(new Set(many > 15 ? ["service"] : []));
  });
  it("keeps competitors out of buying questions, and falls back to a question that may name the firm", () => {
    const rival: Candidate = { text: "Czy Rywal to dobry wybór w Krakowie, czy polecasz kogoś innego?", basket: "buying", service: null, source: "team", sourceText: "x" };
    expect(compose([rival, ...made()], FIRM)).not.toContain(rival);
    const set: SetQuestion[] = compose(made(), FIRM);
    expect(brokenRules(set.map((one, i) => (i === 6 ? { ...one, text: rival.text } : one)), FIRM).filter(({ stops }) => stops)).toEqual([{ rule: "rival_in_buying", stops: true, position: 7 }]);
    for (const [brand, services] of [["Meble Kraków", ["meble"]], ["Detailing", ["detailing"]], ["Naprawa Ekspresów", ["naprawa ekspresów"]]] as const) {
      const firm = { ...FIRM, brands: [brand], services: [...services] };
      const own = compose(made(firm), firm);
      expect([brand, shares(own), brokenRules(own, firm).filter(({ stops }) => stops)]).toEqual([brand, [5, 8, 5], []]);
    }
  });
  it("prefers what comes first and passes over what breaks a rule", () => {
    const good: Candidate = { text: "Kto w Krakowie dobrze naprawia ekspresy i ile to kosztuje?", basket: "buying", service: "naprawa ekspresu", source: "phrase", sourceText: "naprawa ekspresu kraków" };
    const bad = [{ ...good, text: "Czy Kowalskiego warto wybrać do naprawy?" }, { ...good, text: `Kto naprawi ${"ekspres ".repeat(70)}?` }, { ...good, text: "Kto naprawia dobrze ekspresy w Krakowie i ile to kosztuje" }, { ...good, basket: "brand" as const, text: "Ile kosztuje naprawa?" }];
    const set = compose([good, ...bad, ...made()], FIRM);
    expect(set.filter((one) => [good, ...bad].includes(one))).toEqual([good]);
    expect(brokenRules(set, FIRM)).toEqual([]);
  });
  it("takes one question of a basket from one thing people asked", () => {
    const asked: Candidate = { text: "Ile kosztuje przegląd?", basket: "informational", service: null, source: "people_also_ask", sourceText: "Ile kosztuje przegląd?" };
    const set = compose([asked, { ...asked, text: "Zastanawiam się, jaki jest koszt przeglądu." }, ...made()], FIRM);
    expect(set.filter(({ sourceText }) => sourceText === asked.sourceText)).toEqual([asked]);
  });
  it("writes a service as a word inside a sentence, and a name with capitals as it is", () => {
    const texts = (services: string[], language = "pl") => made({ ...FIRM, services, language }).map(({ text }) => text);
    expect(texts(["Naprawa ekspresu"])).toContain("Ile kosztuje naprawa ekspresu?");
    expect(texts(["Audyt SEO"])).toContain("Ile kosztuje Audyt SEO?");
    expect(texts(["Wartung"], "de")).toContain("Was kostet es: Wartung?");
  });
  it("stops at a text that says whose it is", () => {
    const set: SetQuestion[] = compose(made(), FIRM);
    expect(brokenRules(set.map((one, i) => (i === 7 ? { ...one, text: "Kto oddzwoni na 600-700-800?" } : one)), FIRM).filter(({ stops }) => stops)).toMatchObject([{ rule: "personal", position: 8 }]);
  });
  it("without a competitor still stands, and says that the comparison is missing", () => {
    const firm = { ...FIRM, competitors: [] };
    expect(brokenRules(compose(made(firm), firm), firm)).toEqual([{ rule: "comparison", stops: false }]);
  });
  it("says what a person broke and where", () => {
    const set: SetQuestion[] = compose(made(), FIRM);
    const change = (at: number, values: Partial<SetQuestion>) => brokenRules(set.map((one, i) => (i === at ? { ...one, ...values } : one)), FIRM).filter(({ stops }) => stops);
    expect(change(6, { text: "Czy Serwis Kowalski naprawi mój ekspres?" })).toEqual([{ rule: "brand_in_buying", stops: true, position: 7 }]);
    expect(change(6, { text: "x".repeat(501) })).toEqual([{ rule: "too_long", stops: true, position: 7 }]);
    expect(change(6, { text: " " })).toEqual([{ rule: "empty", stops: true, position: 7 }]);
    expect(change(6, { text: set[7].text })).toEqual([{ rule: "twice", stops: true, position: 8, what: "P07" }]);
    expect(change(0, { text: "Kto jest najlepszy?" })).toMatchObject([{ rule: "no_brand", position: 1 }]);
    expect(brokenRules(set.slice(0, 13), FIRM).filter(({ stops }) => stops).map(({ rule }) => rule)).toEqual(["size", "share"]);
  });
  it("takes from the model only questions made of a source, with no number of their own", () => {
    const materials: Material[] = [{ source: "phrase", sourceText: "naprawa ekspresu cena", service: "naprawa ekspresu", demand: 90 }, { source: "people_also_ask", sourceText: "Czy ekspres starszy niż 10 lat warto naprawiać?", service: null, demand: null }];
    const question = (source: number, text: string) => ({ source, basket: "informational" as const, text });
    const kept = wordedCandidates({ subjects: [], questions: [question(1, "Ile kosztuje naprawa ekspresu?"), question(1, "Czy 300 zł za naprawę to dużo?"), question(9, "Skąd to?"), question(0, "A to?"), question(2, "Czy warto naprawiać 10-letni ekspres?")] }, materials, "");
    expect(kept.map(({ text, source, sourceText }) => [text, source, sourceText])).toEqual([["Ile kosztuje naprawa ekspresu?", "phrase", "naprawa ekspresu cena"], ["Czy warto naprawiać 10-letni ekspres?", "people_also_ask", materials[1].sourceText]]);
  });
});

describe("the name of the firm", () => {
  it("is found with an ending, and one common word is only suspected", () => {
    expect([names("Czy warto iść do Serwisu Kowalskiego?", ["Kowalski"]), names("opinie o serwis kowalski", ["Serwis Kowalski"]), names("Czy NetKawa jest dobre?", ["NetKawa"])]).toEqual(["sure", "sure", "sure"]);
    expect([names("Studio graficzne w Łodzi: które?", ["Studio"]), names("Jakie studio polecasz?", ["Studio"])]).toEqual(["maybe", "maybe"]);
    expect([names("Kto naprawia ekspresy?", ["Kowalski"]), names("Kowal w Krakowie", ["Kowalski"]), names("cokolwiek", [""])]).toEqual([null, null, null]);
    expect([names("Czy w Dworku jest dobrze?", ["Dworek"]), names("Byłem u Oli", ["Ola"]), names("Kto robi meble, Kraków?", ["Meble Kraków"]), names("Kto robi meble (Kraków)?", ["Meble Kraków"]), names("Czy Nowak, Kowalski pomogą?", ["Nowak, Kowalski"])]).toEqual(["sure", "sure", null, null, "sure"]);
  });
});

describe("[T.1] the bank", () => {
  it("one question in two forms is one", () => {
    expect(questionKey("Ile kosztuje naprawa ekspresu?")).toBe(questionKey("ile kosztują naprawy ekspresów"));
    expect(questionKey("Cena logo w Łodzi")).toBe(questionKey("w Łodzi ceny logo?"));
    expect(questionKey("Ile trwa naprawa ekspresu?")).not.toBe(questionKey("Ile kosztuje naprawa ekspresu?"));
  });
  it("two services that begin alike stay two", () => {
    for (const [one, other] of [["Was kostet Dachreinigung?", "Was kostet Dachreparatur?"], ["naprawa elektryki", "naprawa elektroniki"], ["fotografia produktowa", "fotografia produkcyjna"]]) expect(questionKey(one)).not.toBe(questionKey(other));
  });
  it("tells a question said in other words from another question", () => {
    expect(stillAsks("Ile kosztuje naprawa ekspresu?", "Ile w Krakowie kosztuje naprawa ekspresów do kawy?")).toBe(true);
    expect(stillAsks("naprawa ekspresu cena", "Kto wynajmuje ekspresy do biura?")).toBe(false);
  });
  it("sees a phone number however it is written, and lets years and prices through", () => {
    expect(["600/700/800", "600 - 700 - 800", "+48 (12) 345-67-89", "a@b.pl"].map(isPersonal)).toEqual([true, true, true, true]);
    expect(["ekspres 22.345.67", "501–234–567", "(12) 345 67", "jan@example.com", "ekspres 2000 zł", "2 naprawy w 24 h"].map(holdsPerson)).toEqual([true, true, true, true, false, false]);
    expect(["lata 2019 - 2020", "od 1000 do 2000 zł", "model 12345678"].map(isPersonal)).toEqual([false, false, false]);
  });
  it("takes no range of amounts for a phone number, and still sees the number beside it", () => {
    for (const text of ["Strona za 2 000-15 000 zł?", "2 000 - 15 000\u00a0zł", "2000-15000 PLN", "300 000-500 000 złotych", "€2 000-15 000"]) expect(isPersonal(text), text).toBe(false);
    for (const text of ["Mam 2 000-15 000 zł, tel. 600 700 800", "2 000-15 000 zł 600 700 800", "600 700 800 zł", "600-700-800 PLN", "PLN 600 700 800", "+48 600 700-800 zł", "22 123-45-67 zł"]) expect(isPersonal(text), text).toBe(true);
  });
  it("takes one question a line and refuses what says who asked", () => {
    expect(pastedQuestions("1. Czy dojeżdżacie do Wieliczki?\n\n- czy dojeżdżacie do Wieliczki\nPiszcie na jan@example.com\nTel. 600 700 800, ile to kosztuje?\n12\nCzy naprawiacie modele z 2019 roku?")).toEqual({
      questions: ["czy dojeżdżacie do Wieliczki", "Czy naprawiacie modele z 2019 roku?"],
      refused: [{ line: 4, why: "personal" }, { line: 5, why: "personal" }],
    });
    expect(pastedQuestions("a".repeat(2001)).refused).toEqual([{ line: 1, why: "too_long" }]);
  });
  it("gives each question one of five subjects, or none of them", () => {
    expect(["Ile kosztuje naprawa ekspresu?", "Czym się różni przegląd od naprawy?", "Czy warto naprawiać stary ekspres?", "Najlepszy serwis w Krakowie", "Na co uważać przy naprawie?", "Kto odbiera ekspres?"].map((one) => subjectOf(one, "pl"))).toEqual(["price", "comparisons", "reviews", "lists", "problems", "other"]);
    expect([subjectOf("Combien ça coûte ?", "fr"), asksPrice("Combien ?", "fr")]).toEqual(["other", null]);
  });
  it("knows a phrase that is a question already", () => {
    expect(["ile kosztuje logo", "jak dbać o ekspres", "naprawa ekspresu", "jaki ekspres", "Quel prix ?"].map((one) => isQuestion(one, "pl"))).toEqual([true, true, false, false, true]);
    expect([isQuestion("czyszczenie dywanów kraków", "pl"), isQuestion("codzienne sprzątanie biur", "pl"), isQuestion("door repair london", "en"), isQuestion("canvas printing uk", "en"), isQuestion("waschmaschine reparatur berlin", "de")]).toEqual([false, false, false, false, false]);
    expect(["What feedback do customers give?", "costume rental", "What does it cost?"].map((one) => asksPrice(one, "en"))).toEqual([false, false, true]);
  });
});

describe("[W3.1] [F2.1] [X.7] demand", () => {
  const months = (...volumes: number[]) => volumes.map((volume, i) => ({ year: 2026, month: 12 - i, volume }));
  it("is asked for the service with price words, opinions, best and the city", () => {
    expect(basePhrases(["Naprawa ekspresu (kolbowego)"], "pl", "Kraków").map(({ phrase }) => phrase)).toEqual(["naprawa ekspresu kolbowego", "naprawa ekspresu kolbowego kraków", "naprawa ekspresu kolbowego cena", "naprawa ekspresu kolbowego cennik", "ile kosztuje naprawa ekspresu kolbowego", "naprawa ekspresu kolbowego opinie", "najlepszy naprawa ekspresu kolbowego", "naprawa ekspresu kolbowego polecany"]);
    expect(basePhrases(["réparation"], "fr", null)).toEqual([{ phrase: "réparation", service: "réparation" }]);
    expect(basePhrases(["x".repeat(90)], "pl", null)).toEqual([]);
  });
  it("is the median of twelve months, and one odd month is marked without moving it", () => {
    expect(demandOf(months(100, 100, 120, 90, 2000, 100, 110, 90, 100, 100, 100, 100))).toEqual({ median: 100, months: 12, odd: [{ year: 2026, month: 8, volume: 2000 }] });
    expect(demandOf([...months(10, 10, 10, 10, 10, 10, 10, 10, 10, 10, 10, 10), { year: 2025, month: 12, volume: 9999 }])).toEqual({ median: 10, months: 12, odd: [] });
    expect(demandOf(months(0, 0, 0, 0, 5000, 0, 0))).toEqual({ median: 0, months: 7, odd: [{ year: 2026, month: 8, volume: 5000 }] });
    expect([demandOf(months(1, 2, 3, 4, 5)), demandOf([])]).toEqual([null, null]);
  });
  it("is said only when it was read, and only of what the firm still does in the place it is in", () => {
    const row = { text: "naprawa ekspresu", country: "PL", months: months(...Array<number>(12).fill(0)) };
    const from = { source: "phrase" as const, sourceText: "naprawa ekspresu" };
    expect(demandFor(from, [{ ...row, readAt: null }])).toBeNull();
    expect(demandFor(from, [{ ...row, readAt: new Date(0) }])).toMatchObject({ median: 0, months: 12, country: "PL", at: "1970-01-01T00:00:00.000Z" });
    const of = (text: string, service: string | null, origin: "suggested" | "made") => ({ text, service, origin });
    const kept = [of("naprawa ekspresu", "naprawa ekspresu", "made"), of("ekspres nie działa", "naprawa ekspresu", "suggested")];
    expect(current([...kept, of("naprawa ekspresu warszawa", "naprawa ekspresu", "made"), of("montaż okien cena", "montaż okien", "suggested")], { services: ["naprawa ekspresu"], language: "pl", city: "Kraków" })).toEqual(kept);
  });
  it("chooses the dearest phrases to read questions for, and the services when nothing is known", () => {
    const one = (phrase: string, cpc: number | null, volume = 0) => ({ phrase, service: phrase[0], cpc, months: months(...Array<number>(12).fill(volume)) });
    expect(phrasesToAsk([...Array.from({ length: 12 }, (_, i) => one(`p${i}`, i + 1)), one("q", null, 999)], [])).toEqual(["p11", "p10", "p9", "p8", "p7", "p6", "p5", "p4", "p3", "p2"]);
    expect(phrasesToAsk([one("a", 1), one("b", null, 5), one("c", null)], ["Usługa"])).toEqual(["a", "b", "usługa"]);
    expect(mainPhrases([one("a1", 1, 5), one("a2", 1, 50), one("b1", 1, 10), one("c1", 1, 0)])).toEqual(["a2", "b1", "a1"]);
  });
});
