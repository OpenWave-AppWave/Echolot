import type { IncomingMessage, ServerResponse } from "node:http";

// Invented websites. One description of each serves the fake website, the fake DataForSEO that reads it and the fake model that
// is asked about it, so that they agree. Nothing but Node.js, as in the other fakes.

type Claim = { type: string; subject: string | null; value: string; quote: string };
type Page = { title: string; /** The lines a person reads. */ lines: string[]; /** Its HTML, where paragraphs say too little. */ body?: string; links?: Record<string, string>; data?: object; status?: number; /** Its text comes with its scripts only. */ scripted?: boolean; /** Leads to this address. */ to?: string; /** What stands in its head besides the title. */ head?: string };
type Website = {
  host: string;
  language: string;
  pages: Record<string, Page>;
  sitemap?: string[];
  /** Behaves as a website should: https, one host, a description and a canonical address on every page. */
  tidy?: boolean;
  /** Its sitemap is an index, names the one file twice and another without its scheme. */
  indexed?: boolean;
  /** Added to robots.txt. */
  robots?: string;
  /** Whoever has one of these in its name is asked whether it is human. */
  refuses?: RegExp;
  headers?: Record<string, string>;
  /** The title before its scripts run, the same on every page. */
  shell?: string;
  /** The title comes in the body, except for the bots that Next.js knows. */
  late?: boolean;
  /** Everybody is asked whether they are human. */
  challenge?: boolean;
  redirect?: string;
  technologies?: object;
  /** Null: no listing with this website, and none on the map. "twice": two of them at one address. */
  listing?: null | "twice";
  /** Too young for the provider's databases of positions. */
  young?: true;
  /** What Google shows as the title of its home page, when that is another one. */
  shownAs?: string;
  /** Closes the connection. */
  dead?: true;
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
      // Nothing leads here: only its menu and footer stand in the HTML.
      "/regulamin": { title: "Pracownia Skrypt", lines: ["Oferta, realizacje, kontakt, regulamin, polityka prywatności, mapa strony.", "Pracownia Skrypt działa od poniedziałku do piątku, w godzinach od ósmej do szesnastej, a na wiadomości odpowiada następnego dnia roboczego."] },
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
  {
    host: "wzor.example",
    language: "pl",
    tidy: true,
    pages: {
      "/": { title: "Stolarnia Wzór", data: { "@type": "LocalBusiness", "@id": "https://wzor.example/#firma", name: "Stolarnia Wzór" }, lines: ["Stolarnia Wzór", "Robimy stoły i ławy z dębu i jesionu na wymiar, od pomiaru w domu klienta po wniesienie gotowego mebla, a każdy stół ma imię stolarza, który go zrobił, i datę."], links: { "/oferta/stoly": "Stoły" } },
      "/oferta/stoly": { title: "Stoły na wymiar", data: { "@type": "Service", name: "Stoły na wymiar" }, lines: ["Stoły na wymiar", "Stół z dębu od 3 200 zł brutto.", "Blat ma 4 cm grubości, olejujemy go trzy razy i uczymy, jak robić to samemu raz w roku, żeby drewno nie szarzało i nie piło wody z kubków."] },
    },
    sitemap: ["/", "/oferta/stoly"],
  },
  {
    host: "aplikacja.example",
    language: "pl",
    tidy: true,
    shell: "Aplikacja",
    pages: {
      "/": { title: "Kursy rysunku", scripted: true, lines: ["Kursy rysunku", "Uczymy rysować w małych grupach, w sobotę rano albo w środę wieczorem, a papier i ołówki czekają na miejscu, więc wystarczy przyjść i usiąść przy sztaludze."] },
      "/oferta/kurs": { title: "Kurs dla początkujących", scripted: true, lines: ["Kurs dla początkujących", "Kurs kosztuje 640 zł.", "Osiem spotkań po dwie godziny, od linii i światłocienia po portret z natury, z krótką rozmową o każdej pracy na koniec zajęć i zadaniem do domu."] },
    },
    sitemap: ["/", "/oferta/kurs"],
  },
  { host: "zakaz.example", language: "pl", tidy: true, robots: "User-agent: GPTBot\nDisallow: /\n", pages: { "/": { title: "Kwiaciarnia Zakaz", lines: ["Kwiaciarnia Zakaz", "Układamy bukiety z kwiatów z okolicznych ogrodów i dowozimy je rowerem po mieście w dwie godziny od zamówienia, a w sobotę także o świcie, zanim otworzą się urzędy."] } }, sitemap: ["/"] },
  { host: "zapora.example", language: "pl", tidy: true, refuses: /GPTBot|ClaudeBot/, headers: { server: "cloudflare", "cf-ray": "8123-WAW" }, pages: { "/": { title: "Rowery Zapora", lines: ["Rowery Zapora", "Naprawiamy rowery miejskie i górskie od ręki, a w zimie przechowujemy je w suchej piwnicy z numerem na ramie, tak że na wiosnę każdy wraca do swojego właściciela."] } }, sitemap: ["/"] },
  { host: "wpis.example", language: "pl", tidy: true, indexed: true, pages: { "/": { title: "Gabinet Wpis", head: '<meta name="robots" content="noindex, nofollow">', lines: ["Gabinet Wpis", "Prowadzimy gabinet masażu w starej kamienicy, w cichym pokoju od podwórza, i umawiamy wizyty tak, żeby nikt nie czekał na korytarzu dłużej niż pięć minut."] }, "/oferta/masaz": { title: "Masaż pleców", head: '<meta name="robots" content="noindex, nofollow">', lines: ["Masaż pleców", "Masaż pleców 150 zł", "Trwa godzinę, a przed nim pytamy o urazy i pracę, bo inaczej masuje się plecy kierowcy, a inaczej kogoś, kto cały dzień siedzi przy biurku."] } }, sitemap: ["/", "/oferta/masaz"] },
  { host: "strumien.example", language: "pl", tidy: true, late: true, pages: { "/": { title: "Żagle Strumień", lines: ["Żagle Strumień", "Szyjemy żagle do małych łodzi i naprawiamy je przez zimę, a na wiosnę sami sprawdzamy na jeziorze, czy leżą tak, jak powinny, zanim oddamy je właścicielom łodzi."] } }, sitemap: ["/"] },
  ...([["bezwizytowki.example", "Hydraulik Bezwizytówki", { listing: null }], ["dwie.example", "Hydraulik Dwie", { listing: "twice" }], ["mloda.example", "Hydraulik Młoda", { young: true }]] as const).map(([host, brand, more], i): Website => ({
    host, language: "pl", tidy: true, sitemap: ["/", "/oferta/kran"], ...more,
    pages: { "/": { title: brand, lines: [brand, `Naprawiamy krany w Krakowie, numer ${i + 1}.`] }, "/oferta/kran": { title: `Naprawa kranu: ${brand}`, lines: ["Naprawa kranu", "Naprawa kranu 150 zł"] } },
    profile: profile(brand, { city: "Kraków", services: [`Naprawa kranu ${host.split(".")[0]}`] }),
  })),
  {
    // Its price in the data is not the price on the page, one link leads nowhere, and one page has no link to it.
    host: "ogrody.example",
    language: "pl",
    tidy: true,
    pages: {
      "/": {
        title: "Ogrody Lipa",
        lines: ["Ogrody Lipa", "Projektujemy i sadzimy ogrody w Krakowie od 2014 roku."],
        links: { "/oferta/projekt": "Projekt ogrodu", "/oferta/nasadzenia": "Nasadzenia", "/o-nas": "O nas", "/blog/wiosna": "Wiosna w ogrodzie", "/nie-ma": "Promocja" },
        data: { "@type": "LocalBusiness", "@id": "https://ogrody.example/#firma", name: "Ogrody Lipa", areaServed: "Kraków" },
        body: '<main><h1>Ogrody Lipa</h1><p>Ogrody Lipa projektują i sadzą ogrody w Krakowie od 2014 roku.</p><p>Tylko Ogrody Lipa dają na rośliny 24 miesiące gwarancji.</p><p>Projektujemy ogrody przy domach i na dachach, dobieramy rośliny do gleby i światła, a po roku przyjeżdżamy sprawdzić, co się przyjęło.</p><img src="/ogrod.jpg"><a href="/oferta/projekt">Projekt ogrodu</a> <a href="/oferta/nasadzenia">Nasadzenia</a> <a href="/o-nas">O nas</a> <a href="/blog/wiosna">Wiosna w ogrodzie</a> <a href="/nie-ma">Promocja</a> <a href="tel:+48123000111">Zadzwoń</a></main>',
      },
      "/oferta/projekt": {
        title: "Projekt ogrodu w Krakowie",
        lines: ["Projekt ogrodu", "Projekt ogrodu kosztuje 1 500 zł brutto."],
        data: { "@type": "Service", name: "Projekt ogrodu", offers: { "@type": "Offer", price: "1800", priceCurrency: "PLN" } },
        body: '<main><h1>Projekt ogrodu</h1><p>Projekt ogrodu kosztuje 1 500 zł brutto.</p><p>Nie projektujemy ogrodów mniejszych niż 50 m2.</p><p>Najpierw mierzymy działkę i badamy glebę, potem rysujemy trzy szkice, a z wybranego robimy pełny projekt z listą roślin.</p><h2>Ile trwa projekt ogrodu?</h2><p>21 dni od pomiaru działki.</p><h2>Czy dojeżdżacie poza Kraków?</h2><p>Tak, do 40 km od Krakowa.</p><a href="/">Ogrody Lipa</a> <a href="mailto:lipa@example.com">Napisz</a></main>',
      },
      "/oferta/nasadzenia": {
        title: "Nasadzenia",
        lines: ["Nasadzenia", "Zapewniamy najlepsze i kompleksowe nasadzenia."],
        body: '<h1>Nasadzenia</h1><h4>Rośliny</h4><p>Zapewniamy najlepsze i kompleksowe nasadzenia dla każdego klienta.</p><p>Sadzimy drzewa, krzewy i byliny, a po pracy sprzątamy teren i zostawiamy krótki opis, jak podlewać rośliny w pierwszych tygodniach.</p><div onclick="zamow()">Zamów</div><a href="/cennik-2026.pdf">Cennik</a>',
      },
      "/o-nas": { title: "O nas", lines: ["O nas", "Firmę prowadzi Ewa Lipa."], links: { "/": "Ogrody Lipa" } },
      "/blog/wiosna": { title: "Wiosna w ogrodzie", lines: ["Wiosna w ogrodzie", "W marcu przytnij róże i odkryj byliny, które były okryte na zimę, a trawnik zostaw w spokoju, dopóki ziemia nie obeschnie po roztopach."], links: { "/": "Ogrody Lipa" } },
      "/oferta/stara": { title: "O nas", lines: ["Dawna oferta", "Tej podstrony nikt już nie szuka."] },
    },
    sitemap: ["/", "/oferta/projekt", "/oferta/nasadzenia", "/o-nas", "/blog/wiosna", "/oferta/stara"],
    profile: profile("Ogrody Lipa", { city: "Kraków", cityEnglish: "Krakow", services: ["Projekt ogrodu", "Nasadzenia"] }),
    claims: [claim("name", "Ogrody Lipa"), price("Projekt ogrodu", "1 500 zł brutto", "Projekt ogrodu kosztuje 1 500 zł brutto.")],
  },
  // A competitor whose pages say more: assistants cite it.
  {
    host: "zielen.example",
    language: "pl",
    pages: { "/": { title: "Zieleń", lines: ["Zieleń", "Projekt ogrodu od 1 200 zł."], body: '<main><h1>Zieleń</h1><p>Projekt ogrodu kosztuje od 1 200 zł brutto.</p><table><tr><th>Usługa</th><th>Cena</th></tr><tr><td>Nasadzenia</td><td>90 zł za m2</td></tr></table><h2>Ile to trwa?</h2><p>14 dni od wizyty.</p><h2>Czy jest gwarancja?</h2><p>Tak, 12 miesięcy na rośliny.</p><p>Ocena 4,9 z 87 opinii w Google, a każdy ogród pokazujemy na zdjęciach przed pracą i po niej.</p></main>' } },
  },
  // Competitors: one that is open, one that asks to be left alone, and one that does not answer.
  { host: "rywal.example", language: "pl", pages: { "/": { title: "Rywal", lines: ["Rywal", "Naprawiamy ekspresy w całym mieście i przywozimy sprzęt zastępczy na czas naprawy, żeby biuro nie zostało rano bez kawy, a rachunek wysyłamy tego samego dnia."], links: { "/oferta": "Oferta", "/cennik": "Cennik", "/prywatne/ceny": "Ceny" } }, "/oferta": { title: "Oferta Rywala", lines: ["Oferta", "Naprawa od 180 zł."] }, "/cennik": { title: "Cennik Rywala", lines: ["Cennik", "Naprawa od 180 zł."] } }, robots: "User-agent: Echolot\nDisallow: /cennik\n\n", sitemap: ["/", "/oferta", "/cennik"] },
  { host: "trzeci.example", language: "pl", pages: { "/": { title: "Trzeci", lines: ["Trzeci"] } }, robots: "User-agent: Echolot\nDisallow: /\n\n" },
  // One of its pages leads to a place that its robots.txt closes, and its sitemap is an index.
  { host: "okrezny.example", language: "pl", indexed: true, robots: "User-agent: Echolot\nDisallow: /zamkniete\n\n", pages: { "/": { title: "Okrężny", lines: ["Okrężny"] }, "/oferta": { title: "Oferta", lines: [], to: "/zamkniete" }, "/zamkniete": { title: "Zamknięte", lines: ["Zamknięte"] } }, sitemap: ["/", "/oferta"] },
  { host: "cisza.example", language: "pl", dead: true, pages: {} },
  { host: "stary.example", language: "pl", redirect: "https://www.kowalski.example/", pages: {} },
  { host: "zgubiona.example", language: "pl", pages: { "/": { title: "404", lines: ["404"], status: 404 } } },
];

const bare = (host: string) => host.replace(/^www\./, "").replace(/:\d+$/, "");
export const siteAt = (host: string) => WEBSITES.find((one) => one.host === bare(host));
/** Files that a test puts on a website, also on one that is not invented here, by their addresses without the scheme. */
export const FILES = new Map<string, string>();
const undone: (() => void)[] = [];
/** A test edits a page as its owner would: every `from` becomes `to`. Without an edit, every page is as written again. */
export function editPage(edit?: { host: string; path: string; from: string; to: string }) {
  if (!edit) {
    for (const undo of undone.splice(0).reverse()) undo();
    return;
  }
  const { pages } = siteAt(edit.host)!;
  const page = pages[edit.path];
  undone.push(() => void (pages[edit.path] = page));
  pages[edit.path] = JSON.parse(JSON.stringify(page).replaceAll(edit.from, edit.to)) as typeof page;
}
/** The website that offers what a phrase is about. */
export const siteOffering = (phrase: string) => WEBSITES.find((one) => ((one.profile?.services as string[] | undefined) ?? []).some((service) => phrase.toLowerCase().includes(service.toLowerCase())));
/** The pages of a website as Google lists them. */
export const pagesAt = (host: string) => Object.entries(siteAt(host)?.pages ?? {}).map(([path, { title }]) => ({ url: `https://${bare(host)}${path}`, title: (path === "/" && siteAt(host)!.shownAs) || title }));
/** Every link of a website, and what the page it leads to answers. */
export const linksAt = (host: string) => Object.entries(siteAt(host)?.pages ?? {}).flatMap(([path, { links = {} }]) => Object.entries(links).filter(([to]) => to.startsWith("/")).map(([to, text]) => ({ from: `https://${bare(host)}${path}`, to: `https://${bare(host)}${to}`, text, status: siteAt(host)!.pages[to] ? (siteAt(host)!.pages[to].status ?? 200) : 404 })));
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

/** The same page as the provider describes it; null for a website that is not invented here. */
export function visitAs(url: string, js: boolean, agent: string) {
  const read = readAs(url, js);
  if (!read) return null;
  const { host, pathname } = new URL(url);
  const site = siteAt(host)!;
  if (site.challenge || site.refuses?.test(agent)) return { status_code: 403, meta: { title: "Just a moment...", content: { plain_text_word_count: 4 } } };
  const page = site.pages[pathname];
  if (!page) return { status_code: 404, meta: { title: "404", content: { plain_text_word_count: 1 } } };
  const said = page.scripted && !js ? [] : page.lines;
  return {
    status_code: read.status,
    meta: { title: site.shell && !js ? site.shell : page.title, canonical: site.tidy ? `https://${bare(host)}${site.shell ? "/" : pathname}` : null, htags: said.length ? { h1: [said[0]] } : {}, content: { plain_text_word_count: said.join(" ").split(/\s+/).filter(Boolean).length } },
  };
}

export function answerAs(request: IncomingMessage, response: ServerResponse) {
  const host = request.headers.host!;
  const site = siteAt(host);
  const path = new URL(request.url ?? "/", "http://fake").pathname;
  const send = (status: number, text: string, type = "text/html; charset=utf-8", headers = {}) => void response.writeHead(status, { "content-type": type, ...headers }).end(text);
  const file = FILES.get(`${host}${path}`);
  if (file !== undefined) return send(200, file, `text/${/^<!doctype html/i.test(file) ? "html" : "plain"}; charset=utf-8`);
  if (!site) return send(404, "no such website");
  if (site.dead) return void request.socket.destroy();
  if (site.redirect) return send(301, "", "text/html", { location: site.redirect });
  if (site.challenge) return send(403, "<title>Just a moment...</title><p>Ray ID 8123</p>");
  if (site.tidy && (host.startsWith("www.") || request.headers["x-forwarded-proto"] === "http")) return send(301, "", "text/html", { location: `https://${bare(host)}${path}` });
  if (path === "/robots.txt") return send(200, `User-agent: *\nAllow: /\n${site.robots ?? ""}${site.sitemap ? `Sitemap: https://${host}/sitemap.xml` : ""}`, "text/plain");
  if (path === "/sitemap.xml" && site.indexed) return send(200, `<sitemapindex>${`<sitemap><loc>https://${host}/page-sitemap.xml</loc></sitemap>`.repeat(2)}<sitemap><loc>${host}/post-sitemap.xml</loc></sitemap></sitemapindex>`, "application/xml");
  if ((path === "/sitemap.xml" || (site.indexed && path === "/page-sitemap.xml")) && site.sitemap) return send(200, `<urlset>${site.sitemap.map((one) => `<url><loc>https://${host}${one}</loc></url>`).join("")}</urlset>`, "application/xml");
  if (site.refuses?.test(request.headers["user-agent"] ?? "")) return send(200, "<title>Just a moment...</title><p>Ray ID 8123</p>", "text/html", { "cf-mitigated": "challenge" });
  const page = site.pages[path];
  if (!page) return send(404, "<title>404</title>");
  if (page.to) return send(302, "", "text/html", { location: page.to });
  const body = page.scripted ? '<div id="root"></div><script src="/_next/static/app.js"></script>' : page.body ?? `${page.lines.map((line) => `<p>${line}</p>`).join("")}${Object.entries(page.links ?? {}).map(([to, text]) => `<a href="${to}">${text}</a>`).join("")}`;
  const about = `<title>${site.shell ?? page.title}</title>${page.head ?? ""}${site.tidy ? `<meta name="description" content="${site.shell ?? page.lines[1]}"><link rel="canonical" href="${site.shell ? "/" : path}">` : ""}`;
  const isLate = site.late && !/bingbot/i.test(request.headers["user-agent"] ?? "");
  send(page.status ?? 200, `<!doctype html><html lang="${site.language}">${isLate ? "<head></head><body>" : ""}${about}${page.data ? `<script type="application/ld+json">${JSON.stringify(page.data)}</script>` : ""}${isLate ? "" : "<body>"}${body}</body></html>`, "text/html; charset=utf-8", site.headers);
}

/** What the model says about the text it got: what stands there, one sentence it made up and one price it got wrong. */
export function readBy(input: string, claims: boolean): object | null {
  const site = WEBSITES.find((one) => one.profile && Object.values(one.pages).some(({ lines }) => lines.length > 1 && input.includes(lines.at(-1)!) && lines.at(-1) !== FOOTER)) ?? (input.includes(FOOTER) ? WEBSITES[0] : undefined);
  if (!site) return null;
  if (!claims) return site.profile!;
  const true_ = site.claims!.filter(({ quote }) => input.includes(quote));
  return { claims: [...true_, claim("client", "Wielka Firma", "Naszym klientem jest Wielka Firma."), ...true_.filter(({ type }) => type === "price").slice(0, 1).map((one) => ({ ...one, value: "777 zł" }))] };
}
