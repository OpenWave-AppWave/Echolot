import { storable } from "@/lib/storable";
import { wordCount } from "@/lib/text";
import { type Offer, numberOf } from "./prices";

// What the structured data of one page describe. A stranger wrote them: every walk ends by depth and by count.

type Node = Record<string, unknown>;
const DEPTH = 20;
const NODES = 5000;
const isNode = (value: unknown): value is Node => typeof value === "object" && value !== null && !Array.isArray(value);
const said = (value: unknown) => (typeof value === "string" ? value.trim().slice(0, 300) || null : null);
const listed = (value: unknown): unknown[] => (value === undefined || value === null ? [] : [value].flat().slice(0, 500));
const typesOf = (node: Node) => listed(node["@type"]).filter((type) => typeof type === "string").map((type) => type.replace(/^https?:\/\/schema\.org\//, ""));

const FIRM = /(?:Organization|LocalBusiness|ProfessionalService|FinancialService|AccountingService|LegalService|EmergencyService|Corporation|Store|Shop|Restaurant|Dentist|Physician|Attorney|Notary|AutoRepair|AutoDealer|HomeAndConstructionBusiness|MedicalBusiness|Hotel|LodgingBusiness|Plumber|Electrician|Locksmith|HousePainter|RoofingContractor|GeneralContractor|MovingCompany|HVACBusiness|Bakery|CafeOrCoffeeShop|BarOrPub|BeautySalon|HairSalon|NailSalon|DaySpa|HealthClub|RealEstateAgent|TravelAgency|InsuranceAgency|EmploymentAgency|Optician|Pharmacy|Florist|ChildCare|VeterinaryCare|SelfStorage|DryCleaningOrLaundry)$/;
/** What a price can be of. The firm itself and a list of offers are not. */
const SOLD = /(?:Service|Product)$/;
const ARTICLE = /(?:Article|BlogPosting|NewsArticle)$/;

export type PageData = {
  blocks: number;
  /** Blocks that are no JSON: nobody reads them. */
  broken: number;
  types: string[];
  /** The firm or the person the website is about. */
  entity: { type: string; id: string | null } | null;
  offers: Offer[];
  /** Offers whose price cannot be read or has no currency. */
  unclear: number;
  /** Questions of `FAQPage`. */
  faq: string[];
  rating: { value: string | null; count: string | null } | null;
  breadcrumbs: boolean;
  website: boolean;
  language: boolean;
  area: boolean;
  priceRange: string | null;
  /** Lists in which two things have one `position`. */
  positions: number;
  article: { author: boolean; date: boolean } | null;
  /** The latest `dateModified`. */
  modified: string | null;
};

function offerOf(node: Node, owner: string | null): Offer | null {
  const inner = listed(node.priceSpecification).filter(isNode)[0] ?? {};
  const [price, low, high] = [numberOf(node.price ?? inner.price), numberOf(node.lowPrice ?? inner.minPrice), numberOf(node.highPrice ?? inner.maxPrice)];
  if (price === null && low === null && high === null) return null;
  const tax = node.valueAddedTaxIncluded ?? inner.valueAddedTaxIncluded;
  const unit = said(inner.unitCode) ?? said(inner.unitText);
  const item = isNode(node.itemOffered) ? said(node.itemOffered.name) : null;
  const [from, to] = price === null ? [low, high] : [price, price];
  const currency = said(node.priceCurrency ?? inner.priceCurrency)?.toUpperCase() ?? null;
  return { name: said(node.name) ?? item ?? owner, low: from, high: to, currency, tax: tax === true ? "gross" : tax === false ? "net" : null, per: unit === "HUR" || /^h/i.test(unit ?? "") ? "hour" : unit === "MON" ? "month" : null, said: `${[...new Set([from, to])].filter((one) => one !== null).join(" - ")} ${currency ?? ""}`.trim() };
}

/** `texts`: what stands in the blocks of JSON-LD, as it was sent. */
export function dataOf(texts: string[]): PageData {
  const found: PageData = { blocks: texts.length, broken: 0, types: [], entity: null, offers: [], unclear: 0, faq: [], rating: null, breadcrumbs: false, website: false, language: false, area: false, priceRange: null, positions: 0, article: null, modified: null };
  const types = new Set<string>();
  const firms: { type: string; id: string | null }[] = [];
  let seen = 0;
  const walk = (value: unknown, depth: number, owner: string | null) => {
    if (depth > DEPTH || seen > NODES) return;
    if (Array.isArray(value)) return value.forEach((one) => walk(one, depth + 1, owner));
    if (!isNode(value)) return;
    seen++;
    const own = typesOf(value);
    const [name, id] = [said(value.name), said(value["@id"])];
    for (const type of own) if (types.size < 100) types.add(type.slice(0, 100));
    const is = (pattern: RegExp) => own.some((type) => pattern.test(type));
    if (is(FIRM) || (is(/^Person$/) && depth <= 2)) firms.push({ type: own[0], id });
    if (is(/Offer$/)) {
      const offer = offerOf(value, owner);
      if (offer?.currency && found.offers.length < 100) found.offers.push(offer);
      // A list of offers that has no price of its own is no flaw.
      else if (!offer?.currency && !(is(/^AggregateOffer$/) && value.offers) && ("price" in value || "lowPrice" in value || "priceSpecification" in value)) found.unclear++;
    }
    if (is(/^FAQPage$/)) for (const one of listed(value.mainEntity)) if (isNode(one) && said(one.name) && found.faq.length < 100) found.faq.push(said(one.name)!);
    if (is(/^AggregateRating$/)) found.rating ??= { value: value.ratingValue === undefined ? null : String(value.ratingValue).slice(0, 20), count: String(value.reviewCount ?? value.ratingCount ?? "").slice(0, 20) || null };
    if (is(/^BreadcrumbList$/)) found.breadcrumbs = true;
    if (is(/^WebSite$/)) found.website = true;
    const modified = said(value.dateModified);
    if (modified && !Number.isNaN(Date.parse(modified)) && (!found.modified || Date.parse(modified) > Date.parse(found.modified))) found.modified = modified.slice(0, 40);
    if (value.inLanguage) found.language = true;
    if (value.areaServed) found.area = true;
    found.priceRange ??= said(value.priceRange);
    if (is(ARTICLE)) found.article ??= { author: listed(value.author).some((one) => (isNode(one) ? !!said(one.name) || !!one["@id"] : !!said(one))), date: !!(said(value.dateModified) ?? said(value.datePublished)) };
    const places = listed(value.itemListElement).filter(isNode).map(({ position }) => position).filter((one) => one !== undefined);
    if (new Set(places.map(String)).size < places.length) found.positions++;
    // An offer is of the service or product that holds it; a list of offers hands its owner on.
    const next = is(/Offer$/) ? (name ?? owner) : is(/OfferCatalog$/) ? owner : is(SOLD) && !is(FIRM) ? name : null;
    for (const one of Object.values(value)) walk(one, depth + 1, next);
  };
  /** One with an `@id` before one without. */
  const main = (fits: (one: { type: string }) => boolean) => firms.find((one) => one.id && fits(one)) ?? firms.find(fits);
  for (const text of texts) {
    try {
      walk(JSON.parse(text, storable), 0, null);
    } catch {
      found.broken++;
    }
  }
  return { ...found, types: [...types].sort(), entity: main(({ type }) => type !== "Person") ?? main(() => true) ?? null };
}

const ABOUT_OPINIONS = /ocen|opini|recenzj|gwiazd|★|rating|review|stars|\/ ?(?:5|10)(?!\d)|google/i;
/** A rating that no visitor can see: neither its value nor the number of opinions stands in the text. */
export const isUnseen = (rating: NonNullable<PageData["rating"]>, text: string) => {
  // A bare number stands on every page: it counts only beside words about opinions.
  const shown = (value: string | null) => !!value && [...text.matchAll(new RegExp(`(?<![\\d.,])${value.replace(/[^\d.,]/g, "").replace(/[.,]/g, "[.,]")}(?![\\d])`, "g"))].slice(0, 100).some(({ index }) => ABOUT_OPINIONS.test(text.slice(Math.max(0, index - 40), index + 40)));
  return wordCount(text) > 0 && !shown(rating.value) && !shown(rating.count);
};
