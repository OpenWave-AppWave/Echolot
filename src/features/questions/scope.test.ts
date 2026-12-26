import { describe, expect, it } from "vitest";
import { type KnownFirm, scopeByRules } from "./scope";

const FIRM: KnownFirm = { brands: ["Serwis Kowalski", "Kowalski"], services: ["naprawa ekspresu"], others: ["Serwis Nowak", "Rywal"], heard: ["DeLonghi", "NFZ", "Serwis AGD"], city: "Kraków", language: "pl" };
const found = (question: string, more: Partial<KnownFirm> = {}) => scopeByRules(question, "people_also_ask", { ...FIRM, ...more });

describe("[U.3] what code can tell about a question", () => {
  it.each([
    ["Ile kosztuje naprawa ekspresu?", "price"],
    ["Naprawa ekspresu od 2 000-15 000 zł to dużo?", "service"],
    ["Czy warto oddać ekspres do naprawy?", "choice"],
    ["Jakie jest ryzyko przy naprawie ekspresu?", "risk"],
    ["Kto robi naprawę ekspresu w Krakowie?", "place"],
    ["Jak przebiega naprawa ekspresu?", "service"],
    ["Czy Serwis Kowalski ma dobre opinie?", "choice"],
    // A comparison that names our firm stays.
    ["Serwis Kowalski czy Rywal?", "choice"],
  ])("works on: %s", (question, scope) => expect(found(question)).toBe(scope));

  it.each([
    ["Czy naprawa ekspresu pod numerem 600 100 200 jest dobra?", "personal"],
    ["Gdzie napisać, jan@example.com, o naprawę ekspresu?", "personal"],
    ["Ile zarabia serwisant przy naprawie ekspresu?", "salary"],
    ["Jakie są zarobki w gastronomii?", "salary"],
    ["Ile kosztuje naprawa ekspresu w firmie Serwis Nowak?", "other_firm"],
    ["Czy Rywal ma dobre opinie?", "other_firm"],
  ])("sets aside: %s", (question, scope) => expect(found(question)).toBe(scope));

  it("leaves to the model what names no service, also with a price or the city in it", () => {
    for (const question of ["Ile kosztuje kawa w Krakowie?", "Jaka pogoda będzie jutro?", "Czy to ryzykowne?", "Jakie wynagrodzenie bierze się za naprawę ekspresu?"]) expect(found(question)).toBeNull();
  });

  it.each([
    "Jakie zarobki trzeba mieć, żeby dostać kredyt hipoteczny?",
    "Czy dostanę kredyt hipoteczny przy niskiej pensji?",
    "Czy fotowoltaika na siebie zarabia?",
    "Ile z pensji może zabrać komornik?",
    "Ile wynosi pensja netto z 6000 brutto?",
    "What salary do I need for a mortgage?",
    "Does solar earn money back?",
    "Welcher Steuerberater verdient Vertrauen?",
  ])("leaves a pay word that is nobody's salary to the model, and keeps a customer's: %s", (question) => {
    expect(found(question)).toBeNull();
    expect(scopeByRules(question, "customer", FIRM)).toBe("kept");
  });

  it("does not take a guest house for a salary, nor a rented car for the pay trade", () => {
    expect(scopeByRules("Jaki pensjonat w Zakopanem wybrać?", "customer", { ...FIRM, services: ["noclegi"], city: "Zakopane" })).toBe("kept");
    expect(scopeByRules("Was verdient ein Fahrer?", "customer", { ...FIRM, services: ["Mietwagen"], language: "de" })).toBe("salary");
    expect(found("serwisant zarobki")).toBe("salary");
  });

  it.each([
    "Ile kosztuje naprawa ekspresu DeLonghi?",
    "Czy naprawa ekspresu jest refundowana przez NFZ?",
    "Gdzie jest dobry serwis AGD?",
    // A firm on record, written as everyday words.
    "Który serwis nowak jest polecany?",
  ])("asks the model about a name only heard of, or not written as a name: %s", (question) => expect(found(question)).toBeNull());

  it("knows a firm on record in a search phrase, which has no capitals", () => {
    expect(found("serwis nowak opinie")).toBe("other_firm");
  });

  it("keeps what a customer or the team wrote, but no number and nobody's salary", () => {
    for (const source of ["customer", "team", "profile"] as const) expect(scopeByRules("Czy Rywal jest tańszy?", source, FIRM)).toBe("kept");
    expect(scopeByRules("Oddzwońcie na 600 100 200", "customer", FIRM)).toBe("personal");
    expect(scopeByRules("Ile zarabia serwisant?", "customer", FIRM)).toBe("salary");
  });

  it("lets the customers of a payroll firm ask about pay", () => {
    expect(found("Od czego zależy pensja i obsługa płac?", { services: ["obsługa płac"] })).toBe("service");
  });
});
