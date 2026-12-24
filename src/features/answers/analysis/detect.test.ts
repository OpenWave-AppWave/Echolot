import { describe, expect, it } from "vitest";
import { detect, isNamed, type Names } from "./detect";

const firm = (names: string[], more: Partial<Names> = {}): Names => ({ names, context: ["Kraków", "Naprawa ekspresu"], notUs: [], ...more });
const named = (text: string, names: Names, isAbout?: boolean) => isNamed(detect(text, names, isAbout));
const why = (text: string, names: Names) => detect(text, names).map((one) => one.why);

describe("[O.5] where an answer names the firm", () => {
  it("in every form of a sentence, with and without Polish letters", () => {
    const one = firm(["Serwis Kowalski"]);
    for (const text of ["Polecam Serwis Kowalski.", "Zadzwoń do Serwisu Kowalskiego", "o SERWISIE KOWALSKIM", "**Serwis Kowalski** – tanio", "serwis-kowalski", "Serwis „Kowalski”"]) expect(named(text, one), text).toBe(true);
    for (const text of ["Napisz do AppWave'u", "z AppWave’em", "AppWave-owi"]) expect(named(text, firm(["AppWave"])), text).toBe(true);
    for (const text of ["w Żółtej Łodzi", "Zolta Lodz", "przed Żółtą Łodzią"]) expect(named(text, firm(["Żółta Łódź"])), text).toBe(true);
    for (const [name, text] of [["Fabryka Kawy", "byłem w Fabryce Kawy"], ["Domek Ekspresu", "pytaj w Domku Ekspresu"], ["Rower Plus", "w Rowerze Plus"]]) expect(named(text, firm([name])), text).toBe(true);
  });

  it("not inside another word, where a Polish letter is a letter", () => {
    expect(named("Kraków: Lampart serwisuje ekspresy", firm(["Lamp"]))).toBe(false);
    expect(named("Kraków, Łódźka przystań", firm(["Łódź"]))).toBe(false);
    expect(named("SerwisKowalskiego2", firm(["Serwis Kowalski"]))).toBe(false);
  });

  it("not in an address: a page that is named is a source, not a mention", () => {
    const one = firm(["Serwis Kowalski", "Kowalski"]);
    for (const text of ["Zobacz https://kowalski.example/serwis-kowalski w Krakowie", "[cennik](https://serwis-kowalski.example/)", "Wejdź na kowalski.example"]) expect(named(text, one), text).toBe(false);
    expect(named("[Serwis Kowalski](https://poradnik.example/)", one)).toBe(true);
  });

  it("a name that is an ordinary word needs its capital and something of the firm near it", () => {
    const one = firm(["Lampa"]);
    expect(why("Do naprawy przyda się lampa. Kraków ma wiele firm.", one)).toEqual(["other_case"]);
    expect(why("Lampa to źródło światła.", one)).toEqual(["no_context"]);
    expect(why("W Krakowie polecam firmę Lampa.", one)).toEqual(["named"]);
    expect(named("Lampa ma dobre opinie.", one, true)).toBe(true);
    expect(why("W Krakowie działa OKO, a nie Oko.", firm(["OKO"]))).toEqual(["named", "other_case"]);
  });

  it("a name on the list of others is masked first, and ours beside it still counts", () => {
    const one = firm(["Kowalski"], { notUs: ["Kowalski i Synowie", "Serwis Kowalski Gdańsk"] });
    expect(why("W Krakowie działa Kowalski i Synowie.", one)).toEqual(["not_us"]);
    expect(why("Kraków: Kowalski i Synowie oraz Kowalski.", one)).toEqual(["not_us", "named"]);
    expect(named("Serwisu Kowalskiego Gdańsk nie polecam, Kraków", one)).toBe(false);
  });

  it("an old name is a name, and a longer name is not counted twice", () => {
    expect(why("Dawny Ekspres-Med w Krakowie", firm(["Serwis Kowalski", "Ekspres-Med"]))).toEqual(["named"]);
    expect(detect("Serwis Kowalski, Kraków", firm(["Kowalski", "Serwis Kowalski"]))).toHaveLength(1);
  });

  it("a long name of others and a long hostile answer take no time", () => {
    const words = Array.from({ length: 40 }, () => "kawa").join(" ");
    const started = performance.now();
    detect(`${words.slice(0, -1)}x Kraków`.repeat(20), firm(["Serwis Kowalski"], { notUs: [words, "a-".repeat(60)] }));
    for (const text of ["a-".repeat(50_000), "](".repeat(50_000), "a.".repeat(50_000)]) detect(text, firm(["Serwis Kowalski"], { notUs: ["a-a-a-a"] }));
    expect(performance.now() - started).toBeLessThan(3000);
  });
});
