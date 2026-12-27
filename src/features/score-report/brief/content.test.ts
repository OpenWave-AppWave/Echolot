import { createFormatter, createTranslator } from "next-intl";
import { describe, expect, it } from "vitest";
import en_ from "../../../../messages/en.json";
import { SUBJECTS } from "@/platform/db/question-kinds";
import type { T } from "../ui/guide-text";
import { commonParts, contentMarkdown, contentOf, ownParts, type TopicKnown, USES, usesOf } from "./content";
import type { BriefFact } from "./data";
import { en } from "./text.en";
import { pl } from "./text.pl";

const about = { locale: "en", messages: en_, timeZone: "UTC" } as const;
const words = { t: createTranslator(about) as unknown as T, format: createFormatter(about), text: en, day: (date: Date) => date.toISOString().slice(0, 10) };
const at = new Date("2026-12-01T10:00:00Z");
const site = { services: ["Projekt ogrodu", "Nasadzenia"], city: "Kraków", language: "pl" };
const fact = (type: BriefFact["type"], value: string, more: Partial<BriefFact> = {}): BriefFact => ({ id: `${type} ${value}`, type, subject: null, value, source: "owner", reference: "a call", sourceDate: "2026-12-01", confirmedAt: at, since: at, addresses: [], ...more });
const onSite = (type: BriefFact["type"], value: string, subject: string | null, ...addresses: string[]) => fact(type, value, { subject, source: "site", reference: null, sourceDate: null, confirmedAt: null, addresses });
const topic = (more: Partial<TopicKnown> = {}): TopicKnown => ({ taskId: "t", question: "Ile kosztuje projekt ogrodu?", subject: "price", source: "people_also_ask", sourceText: "projekt ogrodu cena", service: "Projekt ogrodu", page: null, missing: null, demand: null, vacant: null, isAsked: false, phrases: [], ...more });
const made = (one: Partial<TopicKnown> = {}, stated: BriefFact[] = [], register: BriefFact[] = stated) => contentOf(topic(one), { stated, register, site });
const months = (volume: number) => Array.from({ length: 12 }, (_, i) => ({ year: 2026, month: i + 1, volume }));
const phrase = (text: string, volume: number | null, origin: TopicKnown["phrases"][number]["origin"] = "idea") => ({ text, months: volume === null ? [] : months(volume), origin });

describe("[T.4] the brief of one question", () => {
  it.each(SUBJECTS)("holds the question, where it comes from and the rules of an honest answer about %s", (subject) => {
    const said = contentMarkdown(made({ subject }), words);
    expect(said).toContain("`Ile kosztuje projekt ogrodu?`");
    expect(said).toContain("Question from Google: `projekt ogrodu cena`");
    for (const rule of en.content.topics[subject]) expect(said).toContain(rule);
    for (const other of SUBJECTS) if (other !== subject) expect(said).not.toContain(en.content.topics[other].at(-1)!);
  });

  it("takes a section of a page before a new page", () => {
    const register = [onSite("price", "1 500 zł", "Projekt ogrodu", "/", "/cennik"), onSite("timeline", "14 dni", "projekt ogrodu", "/cennik", "/oferta/projekt-ogrodu"), onSite("price", "90 zł", "Nasadzenia", "/nasadzenia")];
    expect(made({ page: "/blog" }, [], register).where).toEqual({ kind: "better", page: "/blog" });
    // The page that carries the name of the service comes before the one that says more about it.
    expect(made({}, [], register).where).toEqual({ kind: "section", page: "/oferta/projekt-ogrodu" });
    expect(made({}, [], register.slice(0, 1)).where).toEqual({ kind: "section", page: "/cennik" });
    expect(made({}, [], [onSite("price", "1 500 zł", "Projekt ogrodu", "/")]).where).toEqual({ kind: "new", service: "Projekt ogrodu" });
  });

  it("proposes no new page when no page was read or the question names no service", () => {
    expect(made({}, [fact("price", "1 500 zł", { subject: "Projekt ogrodu" })]).where).toEqual({ kind: "choose" });
    expect(made({ service: null, question: "Jak wybrać firmę?" }, [], [onSite("phone", "123", null, "/")]).where).toEqual({ kind: "choose" });
  });

  it("says what will show that it worked, and speaks of assistants only when they are asked", () => {
    const worked = (isAsked: boolean) => ownParts(made({ isAsked }), words).find(({ key }) => key === "worked")!.items;
    expect(worked(true)).toEqual([en.content.worked.site, en.content.worked.asked]);
    expect(worked(false)).toEqual([en.content.worked.site, en.content.worked.notAsked]);
  });
});

describe("[R.5] facts of the brief", () => {
  it("a missing fact is a question to the owner and no value", () => {
    const unconfirmed = onSite("price", "1 234 zł", "Projekt ogrodu", "/oferta");
    const content = made({ missing: "cena od 777 zł" }, [], [unconfirmed]);
    expect(content.facts).toEqual([]);
    expect(content.ask).toContain("prices");
    const said = contentMarkdown(content, words);
    expect(said).toContain(`${en.questions.owner.prices} (\`Projekt ogrodu\`)`);
    expect(said).toContain(en_.tasks.brief.noFacts);
    expect(said).not.toMatch(/1 234|777|zł/);
  });

  it("states a confirmed fact with its source, and then does not ask for it", () => {
    const content = made({ missing: "termin realizacji" }, [fact("price", "1 500 zł brutto", { subject: "projekt ogrodu" }), fact("price", "90 zł", { subject: "Nasadzenia" }), fact("price", "10 zł"), fact("phone", "123 000 111")]);
    expect(content.facts.map(({ value }) => value)).toEqual(["1 500 zł brutto"]);
    expect(content.ask).toEqual(["terms"]);
    const said = contentMarkdown(content, words);
    expect(said).toContain("price, `projekt ogrodu`: `1 500 zł brutto` (the owner: `a call`, 2026-12-01)");
    expect(said).toContain(en.content.lacks("`termin realizacji`"));
  });

  it("does not take a fact of another service, and says how many more there are", () => {
    const many = Array.from({ length: 23 }, (_, i) => fact("differentiator", `wyróżnik ${i}`));
    const content = made({ subject: "comparisons" }, [...many, fact("not_done", "bez nasadzeń zimą", { subject: "Nasadzenia" })]);
    expect([content.facts.length, content.moreFacts]).toEqual([20, 3]);
    expect(content.facts.some(({ type }) => type === "not_done")).toBe(false);
    expect(contentMarkdown(content, words)).toContain(en.content.moreFacts(3));
  });

  it.each([["en", en], ["pl", pl]] as const)("no rule or section in %s holds a price, a time or a range that could be taken for a fact", (_, { content }) => {
    expect(JSON.stringify([content.rules, content.sections, content.topics])).not.toMatch(/\d[\d ]*(?:zł|PLN|EUR|€|\$|%|dni|days)/);
  });
});

it.each([["en", en], ["pl", pl]] as const)("[F4.2] a new page of a service has ten sections in %s, each with its stage, and other briefs have none", (_, text) => {
  expect(text.content.sections).toHaveLength(10);
  for (const section of text.content.sections) expect(section).toMatch(/\((?:.*, )?(?:no stage|bez etapu|stages?|etapy?)[^)]*\)/);
  expect(commonParts({ ...words, text }, true)[0]).toMatchObject({ key: "sections", items: text.content.sections });
  expect(commonParts({ ...words, text }, false).map(({ key }) => key)).toEqual(["rules", "consents"]);
});

it.each([["en", en], ["pl", pl]] as const)("[F4.3] every brief has the twelve rules of a text that can be cited in %s", (_, text) => {
  expect(text.content.rules).toHaveLength(12);
  const said = contentMarkdown(made(), { ...words, text });
  for (const [i, rule] of text.content.rules.entries()) expect(said).toContain(`${i + 1}. ${rule}`);
});

it("[F0.4] every brief reminds of consents and says that the app cannot check them", () => {
  expect(contentMarkdown(made(), words)).toContain(`## ${en_.tasks.brief.consents}\n\n- ${en.content.consents[0]}\n- ${en.content.consents[1]}`);
});

describe("[F2.6] the use of each phrase", () => {
  const phrases = [phrase("projekt ogrodu", 100), phrase("projekty ogrodów", 90), phrase("projekt ogrodu cennik", 80), phrase("projekt ogrodu kraków", 70), phrase("ile kosztuje projekt ogrodu", 60), phrase("projektant zieleni", 50), phrase("architekt zieleni", 40), phrase("aranżacja zieleni", 0), phrase("projekt ogrodu polecany", null, "made"), phrase("zielony taras", null)];
  const uses = (isNewPage: boolean) => Object.fromEntries(usesOf(phrases, { service: "Projekt ogrodu", isNewPage, city: "Kraków", language: "pl" }).map(({ text, use }) => [text, use]));

  it("gives the main heading only on a new page, and to the name of the service", () => {
    expect(uses(true)).toEqual({ "projekt ogrodu": "h1", "projekty ogrodów": "unused", "projekt ogrodu cennik": "price_list", "projekt ogrodu kraków": "title", "ile kosztuje projekt ogrodu": "h2", "projektant zieleni": "lead", "architekt zieleni": "title", "aranżacja zieleni": "unused", "zielony taras": "title" });
    expect(uses(false)).toMatchObject({ "projekt ogrodu": "schema", "projektant zieleni": "lead" });
    expect(new Set([...Object.values(uses(true)), ...Object.values(uses(false))])).toEqual(new Set(USES));
  });

  it("says that unknown demand is no data, never zero", () => {
    const said = contentMarkdown(made({ phrases }), words);
    expect(said).toContain("`zielony taras`. Use: title and description only. Searches a month: no data.");
    expect(said).toContain("`projekt ogrodu cennik`. Use: price list. Searches a month: 80.");
    expect(said).not.toContain("polecany");
  });
});
