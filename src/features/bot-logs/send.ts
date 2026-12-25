import type { Part } from "./read-file";
import type { Stored } from "./store";

/** `code`: which sentence says it. */
export class NotSent extends Error {
  constructor(readonly code: "signed_out" | "busy" | "gone" | "failed") {
    super(code);
  }
}

const pause = (ms: number) => new Promise((done) => setTimeout(done, ms));

/** Sends one part to the app itself. It is stored once however often it comes, so what fails is tried again. */
export async function sendPart(siteId: string, part: Part, wait = pause): Promise<Stored> {
  for (let tried = 1; ; tried++) {
    const answer = await fetch(`/api/sites/${siteId}/logs`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(part) }).catch(() => null);
    const stored = answer?.ok ? ((await answer.json().catch(() => null)) as Stored | null) : null;
    if (stored) return stored;
    if (answer?.status === 401) throw new NotSent("signed_out");
    if (answer?.status === 404) throw new NotSent("gone");
    const isBusy = answer?.status === 429 || answer?.status === 503;
    if (tried >= 6 || (answer && !isBusy && answer.status < 500)) throw new NotSent(isBusy ? "busy" : "failed");
    const seconds = Number(answer?.headers.get("retry-after"));
    await wait(isBusy && seconds > 0 ? Math.min(seconds, 60) * 1000 : 500 * 2 ** tried);
  }
}
