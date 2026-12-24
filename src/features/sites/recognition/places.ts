const LETTERS = Array.from({ length: 26 }, (_, i) => String.fromCharCode(97 + i));
const PAIRS = LETTERS.flatMap((a) => LETTERS.map((b) => a + b));

/** Of a country with several zones, the one most of its people live in. */
const MAIN_ZONE: Record<string, string> = {
  US: "America/New_York", CA: "America/Toronto", MX: "America/Mexico_City", BR: "America/Sao_Paulo", AR: "America/Argentina/Buenos_Aires", CL: "America/Santiago", EC: "America/Guayaquil",
  ES: "Europe/Madrid", PT: "Europe/Lisbon", RU: "Europe/Moscow", CN: "Asia/Shanghai", ID: "Asia/Jakarta", KZ: "Asia/Almaty", AU: "Australia/Sydney", NZ: "Pacific/Auckland", CY: "Asia/Nicosia", MN: "Asia/Ulaanbaatar", UZ: "Asia/Tashkent",
};
// Newer than the types of TypeScript.
const zonesOf = (country: string) => (new Intl.Locale(`und-${country}`) as Intl.Locale & { getTimeZones(): string[] | undefined }).getTimeZones() ?? [];
export const timeZoneOf = (country: string): string => MAIN_ZONE[country] ?? zonesOf(country)[0] ?? "UTC";

// What has a time zone is a country: the list also names groups of them and countries that are no more.
const COUNTRIES = PAIRS.map((pair) => pair.toUpperCase()).filter((code) => new Intl.Locale(`und-${code}`).region === code && zonesOf(code).length > 0);
const LANGUAGES = PAIRS.filter((code) => Intl.getCanonicalLocales(code)[0] === code && new Intl.DisplayNames("en", { type: "language", fallback: "none" }).of(code));
export const isCountry = (code: string) => COUNTRIES.includes(code);
export const isLanguage = (code: string) => LANGUAGES.includes(code);

const named = (codes: string[], locale: string, type: "region" | "language") => {
  const names = new Intl.DisplayNames(locale, { type });
  return codes.map((value) => ({ value, label: names.of(value) ?? value })).sort((a, b) => a.label.localeCompare(b.label, locale));
};
export const countryOptions = (locale: string) => named(COUNTRIES, locale, "region");
export const languageOptions = (locale: string) => named(LANGUAGES, locale, "language");
