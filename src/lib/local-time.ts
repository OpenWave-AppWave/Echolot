/** Minutes ahead of UTC in `zone` at an instant. */
function offset(at: number, zone: string) {
  const name = new Intl.DateTimeFormat("en", { timeZone: zone, timeZoneName: "longOffset" }).formatToParts(at).find((part) => part.type === "timeZoneName")!.value;
  const [, sign, hours, minutes] = /([+-])(\d\d):(\d\d)/.exec(name) ?? [];
  return sign ? (sign === "-" ? -1 : 1) * (Number(hours) * 60 + Number(minutes)) : 0;
}

/**
 * The instant of a local date ("2026-12-28") and time ("07:00") in a time zone. When the clocks go back and the time comes
 * twice, the first one; when they go forward and it does not come at all, as much later as the clocks moved.
 */
export function localInstant(date: string, time: string, zone: string): Date {
  const wanted = Date.parse(`${date}T${time}:00Z`);
  const day = 86_400_000;
  const [before, after] = [wanted - day, wanted + day].map((near) => wanted - offset(near, zone) * 60_000);
  const real = [before, after].filter((at) => at + offset(at, zone) * 60_000 === wanted);
  return new Date(real.length ? Math.min(...real) : before);
}
