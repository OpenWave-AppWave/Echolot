import type { Basket } from "@/platform/db/question-kinds";

// Questions made without the model, in forms that need no declension: the name of a service or city stands as it was given.

type Values = { brand: string; service: string; place: string; competitor: string | null };
type Pattern = (values: Values) => string | null;
/** "Naprawa ekspresu" in the middle of a sentence. A name with another capital in it, as "Audyt SEO", stays as it is; German keeps its nouns. */
const within = (service: string, language: string) => (language === "de" || /\p{Lu}/u.test(service.slice(1)) ? service : service.slice(0, 1).toLowerCase() + service.slice(1));
const upper = (text: string) => text.slice(0, 1).toUpperCase() + text.slice(1);

const PATTERNS: Record<string, Record<Basket, { firm: Pattern[]; service: Pattern[] }>> = {
  pl: {
    brand: {
      firm: [({ brand, competitor }) => competitor && `${brand} czy ${competitor}: kogo wybrać?`, ({ brand }) => `Jakie opinie ma ${brand}?`, ({ brand, place }) => `${brand}${place}: czy warto?`],
      service: [({ brand, service }) => `Czym zajmuje się ${brand} i ile kosztuje ${service}?`, ({ brand, service }) => `${brand}: jak wygląda ${service} i ile trwa?`],
    },
    buying: {
      firm: [],
      service: [
        ({ service, place }) => `Szukam: ${service}${place}. Kogo polecasz i ile to kosztuje?`,
        ({ service, place }) => `${upper(service)}${place}: która firma ma najlepsze opinie?`,
        ({ service, place }) => `${upper(service)}${place}: kto robi to dobrze i w rozsądnej cenie?`,
        ({ service, place }) => `Pierwszy raz zamawiam: ${service}${place}. Kogo wybrać?`,
        ({ service, place }) => `${upper(service)}${place}: podaj trzy firmy i czym się różnią.`,
        ({ service, place }) => `Zależy mi na czasie: ${service}${place}. Do kogo zadzwonić?`,
        ({ service, place }) => `${upper(service)}${place}: komu to zlecić, żeby nie poprawiać?`,
        ({ service, place }) => `Dla małej firmy: ${service}${place}. Kogo polecasz?`,
        ({ service, place }) => `${upper(service)}${place}: kto podaje ceny przed rozmową?`,
      ],
    },
    informational: {
      firm: [],
      service: [({ service }) => `Ile kosztuje ${service}?`, ({ service }) => `Jak wygląda ${service} krok po kroku?`, ({ service }) => `Ile trwa ${service}?`, ({ service }) => `${upper(service)}: od czego zależy cena?`, ({ service }) => `${upper(service)}: na co uważać przy wyborze firmy?`, ({ service }) => `${upper(service)}: o co zapytać przed zamówieniem?`],
    },
  },
  en: {
    brand: {
      firm: [({ brand, competitor }) => competitor && `${brand} or ${competitor}: which one should I choose?`, ({ brand }) => `What are the reviews of ${brand} like?`, ({ brand, place }) => `${brand}${place}: is it worth it?`],
      service: [({ brand, service }) => `What does ${brand} do and how much does it charge for this: ${service}?`, ({ brand, service }) => `${brand}: how does it work and how long does it take: ${service}?`],
    },
    buying: {
      firm: [],
      service: [
        ({ service, place }) => `I'm looking for this: ${service}${place}. Who do you recommend and what does it cost?`,
        ({ service, place }) => `${upper(service)}${place}: which firm has the best reviews?`,
        ({ service, place }) => `${upper(service)}${place}: who does it well at a fair price?`,
        ({ service, place }) => `First time buyer: ${service}${place}. Who should I choose?`,
        ({ service, place }) => `${upper(service)}${place}: name three firms and how they differ.`,
        ({ service, place }) => `I'm short of time: ${service}${place}. Who should I call?`,
        ({ service, place }) => `${upper(service)}${place}: who can I trust to get it right the first time?`,
        ({ service, place }) => `For a small business: ${service}${place}. Who do you recommend?`,
        ({ service, place }) => `${upper(service)}${place}: who gives prices before a call?`,
      ],
    },
    informational: {
      firm: [],
      service: [({ service }) => `How much does it cost: ${service}?`, ({ service }) => `${upper(service)}: how does it work, step by step?`, ({ service }) => `${upper(service)}: how long does it take?`, ({ service }) => `${upper(service)}: what does the price depend on?`, ({ service }) => `${upper(service)}: what should I look out for when choosing a firm?`, ({ service }) => `${upper(service)}: what should I ask before I order?`],
    },
  },
  de: {
    brand: {
      firm: [({ brand, competitor }) => competitor && `${brand} oder ${competitor}: Wen soll ich wählen?`, ({ brand }) => `Welche Bewertungen hat ${brand}?`, ({ brand, place }) => `${brand}${place}: Lohnt sich das?`],
      service: [({ brand, service }) => `Was macht ${brand} und was kostet dort: ${service}?`, ({ brand, service }) => `${brand}: Wie läuft es ab und wie lange dauert es: ${service}?`],
    },
    buying: {
      firm: [],
      service: [
        ({ service, place }) => `Ich suche: ${service}${place}. Wen empfiehlst du und was kostet das?`,
        ({ service, place }) => `${upper(service)}${place}: Welche Firma hat die besten Bewertungen?`,
        ({ service, place }) => `${upper(service)}${place}: Wer macht das gut und zu einem fairen Preis?`,
        ({ service, place }) => `Zum ersten Mal: ${service}${place}. Wen soll ich wählen?`,
        ({ service, place }) => `${upper(service)}${place}: Nenne drei Firmen und ihre Unterschiede.`,
        ({ service, place }) => `Es ist eilig: ${service}${place}. Wen soll ich anrufen?`,
        ({ service, place }) => `${upper(service)}${place}: Wem kann ich das anvertrauen?`,
        ({ service, place }) => `Für eine kleine Firma: ${service}${place}. Wen empfiehlst du?`,
        ({ service, place }) => `${upper(service)}${place}: Wer nennt Preise vor dem Gespräch?`,
      ],
    },
    informational: {
      firm: [],
      service: [({ service }) => `Was kostet es: ${service}?`, ({ service }) => `${upper(service)}: Wie läuft das Schritt für Schritt ab?`, ({ service }) => `${upper(service)}: Wie lange dauert das?`, ({ service }) => `${upper(service)}: Wovon hängt der Preis ab?`, ({ service }) => `${upper(service)}: Worauf soll ich bei der Wahl der Firma achten?`, ({ service }) => `${upper(service)}: Was soll ich vor dem Auftrag fragen?`],
    },
  },
};

export type Made = { text: string; basket: Basket; service: string | null };
/** All questions the patterns give, each pattern for every service before the next one. Empty in a language they do not know. */
export function fromPatterns({ brand, services, city, competitors, language }: { brand: string; services: string[]; city: string | null; competitors: string[]; language: string }): Made[] {
  const known = PATTERNS[language];
  if (!known) return [];
  const values = { brand, place: city ? `, ${city}` : "", competitor: competitors[0] ?? null };
  return (Object.keys(known) as Basket[]).flatMap((basket) => {
    const { firm, service } = known[basket];
    const made = [...firm.map((pattern) => ({ text: pattern({ ...values, service: "" }), service: null })), ...service.flatMap((pattern) => services.map((one) => ({ text: pattern({ ...values, service: within(one, language) }), service: one })))];
    return made.flatMap(({ text, service: about }) => (text ? [{ text, basket, service: about }] : []));
  });
}
