import { asc, gt } from "drizzle-orm";
import { type SignedIn, stillSignedIn } from "@/platform/auth/access";
import { db } from "@/platform/db/client";
import { runEvent } from "@/platform/db/schema";
import { flowSignature } from "./flow";
import { lastEventId, siteFlows } from "./flow-data";

/** Every `lookEvery` ticks: what time alone changed (a silent worker, a slow step), sites and members that are gone. */
export const pace = { tickMs: 1000, lookEvery: 15 };
const PAGE = 500;
/** One member's open pages; a hidden one closes its stream. */
const PER_MEMBER = 12;
/** Further behind than this a page is better drawn again than told everything. */
const CATCH_UP = 5000;

/** `told`: what this page last heard of how its sites stand. */
type Listener = { by: SignedIn; siteId: string | null; cursor: number; told?: string; send: (text: string) => void; end: () => void };
const listeners = new Set<Listener>();
let looping = false;
let ticks = 0;
let stopping = false;

/**
 * Stored events as server-sent events, for one site or for all. One loop reads the database for every open page together.
 * Null when this member already has too many open, or the server is stopping.
 */
export async function openStream({ by, siteId, after }: { by: SignedIn; siteId: string | null; after: number | null }, signal: AbortSignal): Promise<ReadableStream<Uint8Array> | null> {
  const newest = await lastEventId();
  // Nothing is awaited between this count and the new listener, so requests that come at once cannot all pass it.
  if (stopping || [...listeners].filter((listener) => listener.by.id === by.id).length >= PER_MEMBER) return null;
  // An id from the future is from a database that was restored: start from what there is.
  const behind = after === null || after > newest || newest - after > CATCH_UP;
  const encoder = new TextEncoder();
  let listener: Listener;
  return new ReadableStream<Uint8Array>({
    start(controller) {
      const leave = () => {
        if (!listeners.delete(listener)) return;
        try {
          controller.close();
        } catch {
          // The browser closed it first.
        }
      };
      listener = { by, siteId, cursor: behind ? newest : after, send: (text) => controller.enqueue(encoder.encode(text)), end: leave };
      listeners.add(listener);
      signal.addEventListener("abort", leave, { once: true });
      if (signal.aborted) return leave();
      // Tells the page that it is connected; when events were skipped, also that it has to be drawn again.
      listener.send(`retry: 3000\n${message(behind && after !== null ? "changed" : "hello", null, listener.cursor)}`);
      begin();
    },
    cancel: () => listener.end(),
  });
}

const message = (event: string, data: unknown = null, id?: number) => `${id === undefined ? "" : `id: ${id}\n`}event: ${event}\ndata: ${JSON.stringify(data)}\n\n`;

/** One loop, however often pages come and go: only its own end ends it. */
function begin() {
  process.off("SIGTERM", endAll).once("SIGTERM", endAll);
  if (looping) return;
  looping = true;
  setTimeout(tick, pace.tickMs);
}

/** A server that stops would wait for its open streams. The pages come back to the new one by themselves, not to this one. */
function endAll() {
  stopping = true;
  for (const listener of [...listeners]) listener.end();
}

async function tick() {
  try {
    await sendEvents();
    if (++ticks % pace.lookEvery === 0) await look();
  } catch (error) {
    // The database is away: the streams stay open and go on from their cursors.
    console.error(`live: ${error instanceof Error ? error.name : "error"}`);
  }
  if (listeners.size) setTimeout(tick, pace.tickMs);
  else looping = false;
}

async function sendEvents() {
  for (;;) {
    if (!listeners.size) return;
    const from = Math.min(...[...listeners].map(({ cursor }) => cursor));
    const events = await db.select({ id: runEvent.id, siteId: runEvent.siteId, type: runEvent.type }).from(runEvent).where(gt(runEvent.id, from)).orderBy(asc(runEvent.id)).limit(PAGE);
    for (const listener of listeners) {
      // It came during the query, which began after its cursor: the next one starts early enough for it.
      if (listener.cursor < from) continue;
      for (const { id, siteId, type } of events) {
        if (id <= listener.cursor) continue;
        listener.cursor = id;
        if (!listener.siteId || listener.siteId === siteId) listener.send(message("stored", { siteId, type }, id));
      }
    }
    if (events.length < PAGE) return;
  }
}

async function look() {
  // First of all, so that nothing below can put it off.
  for (const listener of [...listeners]) if (!(await stillSignedIn(listener.by))) listener.end();
  if (!listeners.size) return;
  const now = new Date();
  const wanted = [...listeners];
  const only = wanted.every(({ siteId }) => siteId) ? [...new Set(wanted.map(({ siteId }) => siteId!))] : undefined;
  const signatures = new Map((await siteFlows(only, now)).map(({ site, rows }) => [site.id, flowSignature(rows, now, site.timeZone)]));
  const all = JSON.stringify([...signatures]);
  for (const listener of wanted) {
    if (!listeners.has(listener)) continue;
    const stands = listener.siteId ? signatures.get(listener.siteId) : all;
    // Also at the first look: nobody knows what changed between the drawing of the page and now.
    // Said also when nothing changed: a page that hears nothing for long knows that it shows the past.
    listener.send(message(stands !== undefined && stands === listener.told ? "alive" : "changed", null, listener.cursor));
    listener.told = stands;
    if (stands === undefined) listener.end();
  }
}
