import type { IncomingMessage, ServerResponse } from "node:http";

// Invented websites. One description of each serves the fake website, the fake DataForSEO that reads it and the fake model that
// is asked about it, so that they agree. Nothing but Node.js, as in the other fakes.

type Claim = { type: string; subject: string | null; value: string; quote: string };
type Page = { title: string; /** The lines a person reads. */ lines: string[]; links?: Record<string, string>; data?: object; status?: number; /** Its text comes with its scripts only. */ scripted?: boolean; /** Leads to this address. */ to?: string };
type Website = {
  host: string;
  language: string;
  pages: Record<string, Page>;
  sitemap?: string[];
  /** Everybody is asked whether they are human. */
  challenge?: boolean;
  redirect?: string;
  technologies?: object;
  /** Null: no listing with this website. */
  listing?: null;
  /** Others are found under its name. */
  sharedName?: boolean;
  profile?: Record<string, unknown> & { brand: string };
  claims?: Claim[];
};

const price = (subject: string, value: string, quote: string): Claim => ({ type: "price", subject, value, quote });
const claim = (type: string, value: string, quote = value): Claim => ({ type, subject: null, value, quote });
const profile = (brand: string, more: object = {}) => ({ brand, fullName: null, variants: [], businessType: "local_service", country: "PL", language: "pl", city: null, cityEnglish: null, otherCities: [], services: [], voice: "we", gender: null, ...more });
const FOOTER = "Na rynku od 2011 roku. NIP 1234567890.";

const WEBSITES: Website[] = [
  {
    host: "kowalski.example",
    language: "pl",
    pages: {
      "/": { title: "Serwis Kowalski", lines: ["Serwis Kowalski", "Naprawiamy ekspresy do kawy w Krakowie od 2011 roku", "Serwis Kowalski, Długa 5, Kraków", "Zadzwoń: +48 123 456 789", "Naprawa ekspresu od 200 zł brutto.", "Mamy 4,8 na 5 ze 120 opinii w Google, bo oddajemy ekspres w terminie, który podaliśmy przy przyjęciu, i dzwonimy, zanim zaczniemy pracę.", FOOTER], links: { "/oferta/naprawa": "Naprawa ekspresu", "/oferta/przeglad": "Przegląd", "/o-nas": "O nas", "/cennik": "Cennik", "/kontakt": "Kontakt" }, data: { "@type": "LocalBusiness", name: "Serwis Kowalski", telephone: "+48123456789" } },
      "/oferta/naprawa": { title: "Naprawa ekspresu", lines: ["Naprawa ekspresu", "Naprawa ekspresu trwa do 5 dni roboczych.", "Rozbieramy ekspres, czyścimy go i wymieniamy części, które się zużyły, a stare oddajemy razem z opisem tego, co zrobiliśmy i dlaczego.", FOOTER] },
      "/oferta/przeglad": { title: "Przegląd ekspresu", lines: ["Przegląd ekspresu", "Przegląd ekspresu kosztuje 90 zł brutto.", "Raz w roku sprawdzamy uszczelki, młynek i pompę, odkamieniamy cały układ i mówimy, co warto wymienić przed następną wizytą w serwisie u nas.", FOOTER] },
      "/o-nas": { title: "O nas", lines: ["O nas", "Serwis prowadzi Jan Kowalski.", "Nie naprawiamy ekspresów kolbowych.", "Zaczynaliśmy w garażu z jednym stołem, a dziś przyjmujemy ekspresy z całego miasta i okolic, zawsze z krótkim opisem usterki od właściciela.", FOOTER] },
      "/cennik": { title: "Cennik", lines: ["Cennik", "Naprawa ekspresu od 250 zł brutto.", "Dojazd 40 zł", "Diagnoza 0 zł", "Do każdej naprawy dodajemy rachunek i gwarancję, a części liczymy po cenie, którą sami płacimy w hurtowni, bez narzutu za ich sprowadzenie.", FOOTER], data: { "@type": "Service", name: "Przegląd ekspresu", offers: { "@type": "Offer", price: "90.00", priceCurrency: "PLN" } } },
      "/blog/odkamienianie": { title: "Jak odkamieniać ekspres", lines: ["Jak odkamieniać ekspres", "Ekspres odkamieniaj co 3 miesiące, a przy twardej wodzie częściej, bo kamień najpierw zmienia smak kawy, a potem zatyka zawory i kończy się naprawą, której dało się uniknąć.", FOOTER] },
    },
    sitemap: ["/", "/oferta/naprawa", "/o-nas", "/cennik", "/blog/odkamienianie"],
    profile: profile("Serwis Kowalski", { variants: ["Kowalski", "Kowalscy z Krakowa"], city: "Kraków", cityEnglish: "Krakow", services: ["Naprawa ekspresu", "Przegląd ekspresu", "Wynajem ekspresów"] }),
    claims: [
      claim("name", "Serwis Kowalski"), claim("person", "Jan Kowalski", "Serwis prowadzi Jan Kowalski."), claim("address", "Długa 5, Kraków", "Serwis Kowalski, Długa 5, Kraków"), claim("phone", "+48 123 456 789", "Zadzwoń: +48 123 456 789"),
      price("Naprawa ekspresu", "od 200 zł brutto", "Naprawa ekspresu od 200 zł brutto."), price("Naprawa ekspresu", "od 250 zł brutto", "Naprawa ekspresu od 250 zł brutto."), price("Przegląd ekspresu", "90 zł brutto", "Przegląd ekspresu kosztuje 90 zł brutto."),
      { ...claim("timeline", "do 5 dni roboczych", "Naprawa ekspresu trwa do 5 dni roboczych."), subject: "Naprawa ekspresu" }, claim("not_done", "Nie naprawiamy ekspresów kolbowych", "Nie naprawiamy ekspresów kolbowych."),
    ],
  },
  {
    host: "skrypt.example",
    language: "pl",
    pages: {
      "/": { title: "Pracownia Skrypt", scripted: true, lines: ["Pracownia Skrypt", "Projektujemy logo dla firm z całej Polski, a każde pokazujemy w trzech wersjach na prawdziwych wizytówkach, żeby było widać, jak wygląda w użyciu, zanim klient je wybierze."] },
      "/oferta/logo": { title: "Logo", scripted: true, lines: ["Logo", "Logo od 1 200 zł netto.", "Pracę zaczynamy od rozmowy o firmie i jej klientach, potem rysujemy szkice i dopiero z wybranego robimy pełny znak wraz z opisem, jak go używać na co dzień."] },
    },
    sitemap: ["/", "/oferta/logo"],
    technologies: { web_development: { javascript_libraries: ["React"] } },
    listing: null,
    profile: profile("Pracownia Skrypt", { businessType: "national_service", services: ["Logo"] }),
    claims: [claim("name", "Pracownia Skrypt"), price("Logo", "od 1 200 zł netto", "Logo od 1 200 zł netto.")],
  },
  { host: "brama.example", language: "en", challenge: true, pages: { "/": { title: "Just a moment...", lines: ["Just a moment...", "Ray ID 8123"] } } },
  {
    host: "bezmapy.example",
    language: "en",
    pages: {
      "/": { title: "Nomap Tools", lines: ["Nomap Tools", "We sell garden tools online to customers all over Poland and send every order on the day it is placed, with a short note on how to look after the tool so that it lasts.", "Garden spade 80 PLN"], links: { "/shop/spade": "Garden spade", "/about": "About us" } },
      "/shop/spade": { title: "Garden spade", lines: ["Garden spade", "Garden spade 80 PLN", "The blade is made of one piece of steel and the handle of ash wood, so it can be sharpened at home and repaired with parts that we keep in stock for every model."] },
      "/about": { title: "About us", lines: ["About us", "We are a small shop with 3 people who test every tool in their own gardens for a season before it is sold, and we say openly which tools we would not buy again ourselves."] },
    },
    technologies: { sales: { ecommerce: ["Shopify"] } },
    listing: null,
    profile: profile("Nomap Tools", { businessType: "ecommerce", language: "en", services: ["Garden spade"] }),
    claims: [claim("name", "Nomap Tools"), price("Garden spade", "80 PLN", "Garden spade 80 PLN")],
  },
  {
    host: "studio.example",
    language: "pl",
    sharedName: true,
    pages: { "/": { title: "Studio", lines: ["Studio", "Strzyżemy w Dąbrówce i w Łodzi. Nasze Studio działa od 2015 roku i umawia wizyty przez telefon, bo tak najłatwiej ustalić, ile czasu zajmie strzyżenie i czego potrzebują włosy."], links: { "/uslugi/strzyzenie": "Strzyżenie", "/zespol": "Zespół" } }, "/uslugi/strzyzenie": { title: "Strzyżenie", lines: ["Strzyżenie", "Strzyżenie 120 zł", "Przed strzyżeniem pytamy o to, jak układasz włosy w domu, a po nim pokazujemy, jak zrobić to samo w kilka minut bez kosmetyków, których nie masz pod ręką."] }, "/zespol": { title: "Zespół", lines: ["Zespół", "W Studio pracuje pięć osób, które uczą się od siebie nawzajem i co roku jeżdżą razem na szkolenia, a potem opowiadają klientom, czego się tam nauczyły i co z tego warto wypróbować."] } },
    profile: profile("Studio", { city: "Dąbrówce", cityEnglish: "Dabrowka", otherCities: ["Łodzi"], services: ["Strzyżenie"] }),
    claims: [claim("name", "Studio"), price("Strzyżenie", "120 zł", "Strzyżenie 120 zł")],
  },
  { host: "stary.example", language: "pl", redirect: "https://www.kowalski.example/", pages: {} },
  { host: "zgubiona.example", language: "pl", pages: { "/": { title: "404", lines: ["404"], status: 404 } } },
];

const bare = (host: string) => host.replace(/^www\./, "").replace(/:\d+$/, "");
export const siteAt = (host: string) => WEBSITES.find((one) => one.host === bare(host));
export const siteNamed = (name: string) => WEBSITES.find((one) => one.profile?.brand.toLowerCase() === name.toLowerCase());

/** What a reader gets there; null for a website that is not invented here. */
export function readAs(url: string, js: boolean): { status: number; text: string } | null {
  const { host, pathname } = new URL(url);
  const site = siteAt(host);
  if (!site) return null;
  if (site.challenge) return { status: 403, text: site.pages["/"].lines.join("\n\n") };
  const page = site.pages[pathname];
  if (!page) return { status: 404, text: "404" };
  return { status: page.status ?? 200, text: page.scripted && !js ? "" : page.lines.map((line, i) => (i ? line : `# ${line}`)).join("\n\n") };
}

export function answerAs(request: IncomingMessage, response: ServerResponse) {
  const host = request.headers.host!;
  const site = siteAt(host);
  const path = new URL(request.url ?? "/", "http://fake").pathname;
  const send = (status: number, text: string, type = "text/html; charset=utf-8", headers = {}) => void response.writeHead(status, { "content-type": type, ...headers }).end(text);
  if (!site) return send(404, "no such website");
  if (site.redirect) return send(301, "", "text/html", { location: site.redirect });
  if (site.challenge) return send(403, "<title>Just a moment...</title><p>Ray ID 8123</p>");
  if (path === "/robots.txt") return send(200, `User-agent: *\nAllow: /\n${site.sitemap ? `Sitemap: https://${host}/sitemap.xml` : ""}`, "text/plain");
  if (path === "/sitemap.xml" && site.sitemap) return send(200, `<urlset>${site.sitemap.map((one) => `<url><loc>https://${host}${one}</loc></url>`).join("")}</urlset>`, "application/xml");
  const page = site.pages[path];
  if (!page) return send(404, "<title>404</title>");
  if (page.to) return send(302, "", "text/html", { location: page.to });
  const body = page.scripted ? '<div id="root"></div><script src="/_next/static/app.js"></script>' : `${page.lines.map((line) => `<p>${line}</p>`).join("")}${Object.entries(page.links ?? {}).map(([to, text]) => `<a href="${to}">${text}</a>`).join("")}`;
  send(page.status ?? 200, `<!doctype html><html lang="${site.language}"><title>${page.title}</title>${page.data ? `<script type="application/ld+json">${JSON.stringify(page.data)}</script>` : ""}<body>${body}</body></html>`);
}

/** What the model says about the text it got: what stands there, one sentence it made up and one price it got wrong. */
export function readBy(input: string, claims: boolean): object | null {
  const site = WEBSITES.find((one) => one.profile && Object.values(one.pages).some(({ lines }) => lines.length > 1 && input.includes(lines.at(-1)!) && lines.at(-1) !== FOOTER)) ?? (input.includes(FOOTER) ? WEBSITES[0] : undefined);
  if (!site) return null;
  if (!claims) return site.profile!;
  const true_ = site.claims!.filter(({ quote }) => input.includes(quote));
  return { claims: [...true_, claim("client", "Wielka Firma", "Naszym klientem jest Wielka Firma."), ...true_.filter(({ type }) => type === "price").slice(0, 1).map((one) => ({ ...one, value: "777 zł" }))] };
}
