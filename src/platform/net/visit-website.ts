import { promisify } from "node:util";
import { gzip } from "node:zlib";
import type { StepContext } from "@/platform/runs/steps";
import { readWebsite, type WebsiteAnswer, WebsiteError } from "./read-website";
import { takeTurn } from "./turn";

const pack = promisify(gzip);

export type OwnReading = { answer: WebsiteAnswer; error?: undefined } | { answer?: undefined; error: WebsiteError };

type How = { maxBytes?: number; userAgent?: string; accept?: string };
/** Our own visit. A website that does not answer is a result too. */
export const visit = (address: string, { signal }: Pick<StepContext, "signal">, how: How = {}): Promise<OwnReading> =>
  readWebsite(address, { signal, turn: takeTurn, ...how }).then((answer) => ({ answer }), (error: unknown) => {
    if (error instanceof WebsiteError) return { error };
    throw error;
  });

/** Everything a visit got, ready to be stored, so that whatever was concluded can be computed again. A cookie is a secret of the website. */
export async function packedAnswer({ asked, hops, address, status, headers, text }: WebsiteAnswer): Promise<{ body: Buffer; bytes: number }> {
  const kept = { ...headers };
  delete kept["set-cookie"];
  const body = Buffer.from(JSON.stringify({ asked, hops, address, status, headers: kept, text }));
  return { body: await pack(body), bytes: body.length };
}
