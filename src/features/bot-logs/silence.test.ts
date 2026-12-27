import { expect, it } from "vitest";
import { silentSince } from "./silence";

it("[F9.3] a server is silent after 3 hours, an app after 24, and one that never called is not", () => {
  const now = new Date("2026-12-27T12:00:00Z");
  const ago = (minutes: number) => new Date(now.getTime() - minutes * 60_000);
  for (const [kind, hours] of [["server", 3], ["app", 24]] as const) {
    expect(silentSince({ kind, heartbeatAt: ago(hours * 60) }, now)).toBeNull();
    expect(silentSince({ kind, heartbeatAt: ago(hours * 60 + 1) }, now)).toEqual(ago(hours * 60 + 1));
    expect(silentSince({ kind, heartbeatAt: null }, now)).toBeNull();
  }
});
