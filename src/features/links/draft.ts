import type { PlaceReason } from "@/platform/db/schema";

// One message for one website, with a reason why its reader gains. Code writes it from the reason and from what the firm says
// of itself, and a person corrects it and sends it from their own mail: the app has no way to send it and looks for no address.

export type FirmWords = { brand: string; city: string | null; services: string[]; /** Our website, as a whole address. */ home: string };

/** What a stranger wrote goes into the message as one short line. */
const line = (text: string) => text.replace(/\s+/g, " ").trim().slice(0, 120);
type Say = { [Code in PlaceReason["code"]]: (reason: Extract<PlaceReason, { code: Code }>, firm: { brand: string; home: string; does: string }) => string };

const PL: Say = {
  dead: ({ pages: [{ url, to }] }, { home }) => `na stronie ${url} jest link do ${to}. Ta podstrona już nie działa, więc Państwa czytelnicy trafiają na błąd.\n\nNasza strona działa pod adresem ${home}\nCzy mogą Państwo podmienić ten link?`,
  mention: ({ pages: [{ url }] }, { brand, home }) => `na stronie ${url} piszą Państwo o firmie ${brand}. Dziękujemy.\n\nNie ma tam adresu naszej strony, więc czytelnik musi go szukać sam. Czy mogą Państwo dodać link do ${home}?`,
  cited: ({ urls: [url] }, { brand, home, does }) => `piszę w sprawie Państwa strony${url ? ` ${url}` : ""}. Powołują się na nią asystenci AI, gdy ktoś pyta o firmę z naszej branży.\n\n${brand} to firma, która się tym zajmuje: ${does}. Czy mogą Państwo ją dodać? Wszystkie dane da się sprawdzić na stronie ${home}`,
  press: ({ url, title }, { brand, home, does }) => `${title ? `przeczytaliśmy Państwa artykuł „${line(title)}”` : "przeczytaliśmy Państwa artykuł"} (${url}).\n\n${brand} działa w tej samej branży: ${does}. Jeśli wrócą Państwo do tego tematu, chętnie odpowiemy na pytania i pokażemy, jak to wygląda w praktyce. O firmie: ${home}`,
  rivals: (_, { brand, home, does }) => `na Państwa stronie są linki do firm z naszej branży, więc pewnie szukają ich tam też klienci.\n\n${brand} zajmuje się tym samym: ${does}. Czy przyjmują Państwo nowe firmy? Dane do sprawdzenia: ${home}`,
};
const EN: Say = {
  dead: ({ pages: [{ url, to }] }, { home }) => `your page ${url} links to ${to}. That page does not work any more, so your readers land on an error.\n\nOur website is at ${home}\nCould you change the link?`,
  mention: ({ pages: [{ url }] }, { brand, home }) => `your page ${url} writes about ${brand}. Thank you.\n\nIt does not give the address of our website, so a reader has to look for it. Could you add a link to ${home}?`,
  cited: ({ urls: [url] }, { brand, home, does }) => `I am writing about your page${url ? ` ${url}` : ""}. AI assistants cite it when somebody asks about a firm of our trade.\n\n${brand} does just that: ${does}. Could you add it? Everything can be checked at ${home}`,
  press: ({ url, title }, { brand, home, does }) => `we read your article${title ? ` "${line(title)}"` : ""} (${url}).\n\n${brand} works in the same trade: ${does}. If you come back to this topic, we will gladly answer questions and show how it looks in practice. About the firm: ${home}`,
  rivals: (_, { brand, home, does }) => `your website links to firms of our trade, so customers probably look for them there too.\n\n${brand} does the same: ${does}. Do you take new firms? What can be checked: ${home}`,
};

/** `reason`: the strongest that stands. In Polish for a Polish website, else in English. */
export function draftFor(reason: PlaceReason, { brand, city, services, home }: FirmWords, language: string): string {
  const [say, hello, end] = language === "pl" ? [PL, "Dzień dobry,", "Pozdrawiam"] : [EN, "Hello,", "Kind regards"];
  const does = [services.slice(0, 3).join(", ") || brand, ...(city ? [city] : [])].join(", ");
  // The reason and its line have the same code, which the type cannot follow through the index.
  const write = say[reason.code] as (reason: PlaceReason, firm: { brand: string; home: string; does: string }) => string;
  return `${hello}\n\n${write(reason, { brand, home, does })}\n\n${end}\n${brand}`;
}
