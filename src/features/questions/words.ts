import type { Subject } from "@/platform/db/question-kinds";

// What code knows about a language. In others the found questions are used as they are, and what cannot be checked is not claimed.

type Language = {
  /** What people add to a service when they search. */
  phrases: (service: string) => string[];
  asks: RegExp;
  subjects: [Subject, RegExp][];
};
const word = (names: string) => new RegExp(`(?<!\\p{L})(?:${names})`, "iu");

/** The same as whole words: "co" is not the beginning of "codzienne". */
const whole = (names: string) => new RegExp(`(?<!\\p{L})(?:${names})(?!\\p{L})`, "iu");

const LANGUAGES: Record<string, Language> = {
  pl: {
    phrases: (service) => [`${service} cena`, `${service} cennik`, `ile kosztuje ${service}`, `${service} opinie`, `najlepszy ${service}`, `${service} polecany`],
    asks: whole("ile|jak|jaki\\p{L}*|co|czy|kto|kogo|komu|gdzie|kiedy|dlaczego|czym|który|która|które|po co|na czym"),
    subjects: [
      ["price", word("ile (?:to )?kosztuj|ile się płaci|ile zapłac|cen[aęyo]|cennik|koszt|stawk|w cenie")],
      ["comparisons", word("czym się różni|różnic|lepiej|lepsz[ye] .* czy|porównan|zamiast|vs|albo")],
      ["reviews", word("opini|czy warto|polecan|recenzj|zadowolen")],
      ["lists", word("najleps|ranking|zestawieni|top \\d")],
      ["problems", word("problem|ryzyk|uważać|błęd|wad[ay]|nie działa|reklamacj|psuje|dlaczego")],
    ],
  },
  en: {
    phrases: (service) => [`${service} price`, `${service} cost`, `how much does ${service} cost`, `${service} reviews`, `best ${service}`],
    asks: whole("how|what|which|who|whom|where|when|why|is|are|do|does|can|should"),
    subjects: [
      ["price", whole("how much|prices?|priced|pricing|costs?|charges?|charged|fees?")],
      ["comparisons", word("difference|versus|vs|better than|or should|compare|instead of")],
      ["reviews", word("review|worth it|recommend|satisfied|any good")],
      ["lists", word("best|top \\d|ranking")],
      ["problems", word("problem|risk|avoid|mistake|wrong|downside|complain|why")],
    ],
  },
  de: {
    phrases: (service) => [`${service} preis`, `${service} kosten`, `was kostet ${service}`, `${service} erfahrungen`, `beste ${service}`],
    asks: whole("wie|was|welche\\p{L}*|wer|wen|wo|wann|warum|ist|sind|kann|soll"),
    subjects: [
      ["price", word("was kostet|wie teuer|preis|kosten|kostet|gebühr")],
      ["comparisons", word("unterschied|vergleich|besser als|statt|vs")],
      ["reviews", word("erfahrung|bewertung|lohnt|empfehl")],
      ["lists", word("beste|top \\d|ranking")],
      ["problems", word("problem|risik|fehler|vermeiden|nachteil|warum")],
    ],
  },
};
export const languageOf = (code: string): Language | null => LANGUAGES[code] ?? null;

/** Null: code cannot tell in this language. */
export const asksPrice = (question: string, language: string): boolean | null => languageOf(language)?.subjects[0][1].test(question) ?? null;
export const subjectOf = (question: string, language: string): Subject => languageOf(language)?.subjects.find(([, sign]) => sign.test(question))?.[0] ?? "other";
/** Whether a search phrase is a question already, so that it can go to the bank in the words people used. */
export const isQuestion = (phrase: string, language: string) => phrase.trim().endsWith("?") || (languageOf(language)?.asks.exec(phrase.trim())?.index === 0 && phrase.trim().split(/\s+/).length > 2);
