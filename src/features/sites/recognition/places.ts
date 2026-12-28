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

/**
 * What has a time zone is a country: the platform also names groups of them and countries that are no more. Written down,
 * because asking for every zone takes over half a second; a test compares the list with the platform.
 */
const COUNTRIES = (
  "AD AE AF AG AI AL AM AO AQ AR AS AT AU AW AX AZ BA BB BD BE BF BG BH BI BJ BL BM BN BO BQ BR BS BT BW BY BZ CA " +
  "CC CD CF CG CH CI CK CL CM CN CO CR CU CV CW CX CY CZ DE DJ DK DM DO DZ EC EE EG EH ER ES ET FI FJ FK FM FO FR " +
  "GA GB GD GE GF GG GH GI GL GM GN GP GQ GR GS GT GU GW GY HK HN HR HT HU ID IE IL IM IN IO IQ IR IS IT JE JM JO " +
  "JP KE KG KH KI KM KN KP KR KW KY KZ LA LB LC LI LK LR LS LT LU LV LY MA MC MD ME MF MG MH MK ML MM MN MO MP MQ " +
  "MR MS MT MU MV MW MX MY MZ NA NC NE NF NG NI NL NO NP NR NU NZ OM PA PE PF PG PH PK PL PM PN PR PS PT PW PY QA " +
  "RE RO RS RU RW SA SB SC SD SE SG SH SI SJ SK SL SM SN SO SR SS ST SV SX SY SZ TC TD TF TG TH TJ TK TL TM TN TO " +
  "TR TT TV TW TZ UA UG UM US UY UZ VA VC VE VG VI VN VU WF WS YE YT ZA ZM ZW"
).split(" ");
export const isCountry = (code: string) => COUNTRIES.includes(code);
const languages = new Intl.DisplayNames("en", { type: "language", fallback: "none" });
export const isLanguage = (code: string) => /^[a-z]{2}$/.test(code) && Intl.getCanonicalLocales(code)[0] === code && !!languages.of(code);

const named = (codes: string[], locale: string, type: "region" | "language") => {
  const names = new Intl.DisplayNames(locale, { type });
  return codes.map((value) => ({ value, label: names.of(value) ?? value })).sort((a, b) => a.label.localeCompare(b.label, locale));
};
export const countryOptions = (locale: string) => named(COUNTRIES, locale, "region");
export const languageOptions = (locale: string) => named(PAIRS.filter(isLanguage), locale, "language");
