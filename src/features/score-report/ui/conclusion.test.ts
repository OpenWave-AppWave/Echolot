import { createTranslator } from "next-intl";
import { describe, expect, it } from "vitest";
import en from "../../../../messages/en.json";
import pl from "../../../../messages/pl.json";
import { STAGES } from "../rubric";
import type { Bottleneck } from "../score";
import { type Conclusion, conclusionText, heldOf, heldText, saidText } from "./conclusion";
import type { T } from "./guide-text";

const failed = (error: Error) => {
  throw error;
};
const wordsIn = (locale: "en" | "pl") => createTranslator({ locale, messages: { en, pl }[locale], onError: failed }) as unknown as T;
const PL = wordsIn("pl");
const EN = wordsIn("en");

const known = (hits: number, isPart = false): Conclusion["buying"] => ({ state: "known", hits, of: 40, isPart });
const stopsAt = (more: Partial<Extract<Bottleneck, { state: "known" }>> = {}): Bottleneck => ({ state: "known", stage: 3, points: 1, isWeakest: false, needsAccess: false, isUnseen: false, holdsLater: false, because: null, ...more });
const given = (more: Partial<Conclusion> = {}): Conclusion => ({ phase: null, buying: known(3), stops: stopsAt(), ...more });

describe("the conclusion above the figures", () => {
  it.each<[string, Partial<Conclusion>, string, string]>([
    ["known", {}, "Asystenci polecają firmę w 3 z 40 odpowiedzi zakupowych. Najwięcej do poprawy: dostęp botów do strony.", "Assistants recommend the firm in 3 of 40 buying answers. Most to improve: bot access to the website."],
    ["never recommended", { buying: known(0) }, "Asystenci nie polecają firmy w żadnej z 40 odpowiedzi zakupowych. Najwięcej do poprawy: dostęp botów do strony.", "Assistants recommend the firm in none of 40 buying answers. Most to improve: bot access to the website."],
    ["partly read", { buying: known(0, true) }, "Firma jest polecana w 0 z 40 przeczytanych odpowiedzi zakupowych. Najwięcej do poprawy: dostęp botów do strony.", "0 of 40 buying answers read recommend the firm. Most to improve: bot access to the website."],
    ["too few answers", { buying: { state: "few" } }, "Za mało odpowiedzi, by powiedzieć, jak często asystenci polecają firmę. Najwięcej do poprawy: dostęp botów do strony.", "Too few answers to say how often assistants recommend the firm. Most to improve: bot access to the website."],
    ["no answer that counts", { buying: { state: "unread" } }, "Nie wiadomo jeszcze, czy asystenci polecają firmę. Najwięcej do poprawy: dostęp botów do strony.", "It is not known yet whether assistants recommend the firm. Most to improve: bot access to the website."],
    ["nothing holds it back", { stops: { state: "none" } }, "Asystenci polecają firmę w 3 z 40 odpowiedzi zakupowych. Nic jej nie blokuje.", "Assistants recommend the firm in 3 of 40 buying answers. Nothing blocks it."],
    ["a stage without points", { stops: { state: "unknown", unread: [2] } }, "Asystenci polecają firmę w 3 z 40 odpowiedzi zakupowych. Nie wszystkie etapy strony mają ocenę.", "Assistants recommend the firm in 3 of 40 buying answers. Not every stage of the website is scored."],
    ["the weakest stage stops nothing", { stops: stopsAt({ isWeakest: true }) }, "Asystenci polecają firmę w 3 z 40 odpowiedzi zakupowych. Nic jej nie blokuje, najsłabszy punkt: dostęp botów do strony.", "Assistants recommend the firm in 3 of 40 buying answers. Nothing blocks it, weakest: bot access to the website."],
    ["no fault seen, not all checked", { stops: stopsAt({ isUnseen: true, needsAccess: true }) }, "Asystenci polecają firmę w 3 z 40 odpowiedzi zakupowych. Nie wszystko sprawdzono: dostęp botów do strony.", "Assistants recommend the firm in 3 of 40 buying answers. Not everything was checked: bot access to the website."],
    // What an earlier measurement found is not said while the next one works.
    ["running", { phase: "running" }, "Pomiar trwa, a wnioski pojawią się, gdy się skończy.", "The measurement is under way, and its conclusion appears when it ends."],
    ["running again", { phase: "repeating" }, "Trwa nowy pomiar, a liczby poniżej pochodzą z poprzedniego.", "A new measurement is under way, and the numbers below are from the previous one."],
    ["reading", { phase: "reading" }, "Model czyta odpowiedzi, a wnioski pojawią się, gdy skończy.", "A model is reading the answers, and the conclusion appears when it ends."],
    ["stopped at the limit", { phase: "stopped" }, "Czytanie odpowiedzi czeka, aż administrator podniesie limit kosztów.", "Reading the answers waits until an admin raises the cost limit."],
    ["waits for a tool", { phase: "waits" }, "Pomiar stoi, bo jedno z narzędzi czeka na administratora.", "The measurement stands still, because one of the tools waits for an admin."],
  ])("%s", (_, more, polish, english) => {
    expect(conclusionText(given(more), PL)).toBe(polish);
    expect(conclusionText(given(more), EN)).toBe(english);
  });

  it("has at most 20 words whatever is known, at every stage, in both languages", () => {
    const buying: Conclusion["buying"][] = [known(3), known(0), known(3, true), { state: "few" }, { state: "unread" }];
    const stops: Bottleneck[] = [{ state: "none" }, { state: "unknown", unread: [1] }, ...STAGES.flatMap((stage) => [stopsAt({ stage }), stopsAt({ stage, isWeakest: true }), stopsAt({ stage, isUnseen: true })])];
    for (const t of [PL, EN])
      for (const conclusion of [...(["running", "repeating", "reading", "stopped", "waits"] as const).map((phase) => given({ phase })), ...buying.flatMap((one) => stops.map((stop) => given({ buying: one, stops: stop })))]) {
        const text = conclusionText(conclusion, t);
        expect(text.split(/\s+/).length, text).toBeLessThanOrEqual(20);
      }
  });

  it("says each half alone: the first one on top, the second one above the stages", () => {
    for (const t of [PL, EN]) expect(`${saidText(given(), t)} ${heldText(given(), t)}`).toBe(conclusionText(given(), t));
    const stage = (stage: 1 | 2 | 3 | 4 | 5, points: 0 | 1 | 2 | 3 | null) => ({ stage, points, verdict: null, decided: [], missing: [], unread: [] });
    // What was judged and lacks points is named although another stage was not read.
    expect(heldText(heldOf([stage(1, null), stage(2, 3), stage(3, 1), stage(4, 3), stage(5, 3)]), EN)).toBe("Certainly to improve: bot access to the website.");
    expect(heldText(heldOf([1, 2, 3, 4, 5].map((one) => stage(one as 1, 3))), EN)).toBe("Nothing blocks it.");
  });
});
