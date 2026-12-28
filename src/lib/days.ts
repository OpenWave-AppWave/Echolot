// Days as "2026-12-28", which compare as text. A day is one of a time zone: of the property, or of the site.

/** Making one takes about a hundred times as long as using it, and a page asks for thousands of days. */
const inZone = new Map<string, Intl.DateTimeFormat>();
export function dayIn(at: Date, zone: string) {
  if (!inZone.has(zone)) inZone.set(zone, new Intl.DateTimeFormat("en-CA", { timeZone: zone }));
  return inZone.get(zone)!.format(at);
}
export const addDays = (day: string, days: number) => new Date(Date.parse(`${day}T12:00:00Z`) + days * 86_400_000).toISOString().slice(0, 10);
export function addMonths(day: string, months: number) {
  const date = new Date(`${day.slice(0, 7)}-01T12:00:00Z`);
  date.setUTCMonth(date.getUTCMonth() + months);
  return date.toISOString().slice(0, 10);
}
/** Each month that the days from `from` to `to` touch, as "2026-12", the oldest first. */
export function monthsIn(from: string, to: string) {
  const months: string[] = [];
  for (let month = `${from.slice(0, 7)}-01`; month <= to; month = addMonths(month, 1)) months.push(month.slice(0, 7));
  return months;
}
/** The part of a month that lies between `from` and `to`. */
export function monthPart(month: string, from: string, to: string) {
  const [first, last] = [`${month}-01`, addDays(addMonths(`${month}-01`, 1), -1)];
  return { startDate: first > from ? first : from, endDate: last < to ? last : to };
}
