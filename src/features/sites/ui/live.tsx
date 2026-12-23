"use client";

import { useFormatter, useTranslations } from "next-intl";
import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import { SILENT_AFTER_MS } from "@/platform/runs/flow";

/**
 * Draws the page again when an event is stored, at most once a second. `after` is the newest event the page was drawn with.
 * The stream speaks every 15 s also when nothing changed. Once it is silent for as long as a worker may be, the page says that
 * it shows the past, and since when.
 * A hidden tab holds no connection: browsers allow only a few, and somebody may have many tabs of the app open.
 */
export function Live({ siteId, timeZone, after }: { siteId?: string; timeZone?: string; after: number }) {
  const router = useRouter();
  const t = useTranslations("runs");
  const format = useFormatter();
  const [lostAt, setLostAt] = useState<number | null>(null);
  useEffect(() => {
    let seen = after;
    let source: EventSource | undefined;
    let drawing: ReturnType<typeof setTimeout> | undefined;
    let retry: ReturnType<typeof setTimeout> | undefined;
    let drawnAt = 0;
    let failures = 0;
    let interrupted = false;
    let heardAt = Date.now();
    let silence: ReturnType<typeof setTimeout> | undefined;
    const waitForSilence = (atLeast = 0) => {
      clearTimeout(silence);
      silence = setTimeout(() => setLostAt(heardAt), Math.max(atLeast, heardAt + SILENT_AFTER_MS - Date.now()));
    };

    const draw = () => {
      drawing ??= setTimeout(() => {
        drawing = undefined;
        // A refresh that fails makes Next.js load the address anew, which offline leaves the browser's error page. The page is
        // drawn once the stream is back. shortcut: a connection lost during the refresh itself still does that; Next.js has
        // `experimental.useOffline` for it, to switch on when it is stable.
        if (!navigator.onLine || source?.readyState !== EventSource.OPEN) {
          interrupted = true;
          return;
        }
        drawnAt = Date.now();
        router.refresh();
      }, Math.max(0, drawnAt + 1000 - Date.now()));
    };
    const url = () => `/api/live?after=${seen}${siteId ? `&site=${siteId}` : ""}`;
    const note = (event: MessageEvent) => {
      seen = Number(event.lastEventId) || seen;
      heardAt = Date.now();
      setLostAt(null);
      waitForSilence();
    };
    const close = () => {
      clearTimeout(retry);
      source?.close();
      source = undefined;
    };
    const open = () => {
      close();
      source = new EventSource(url());
      source.addEventListener("hello", (event) => {
        note(event);
        failures = 0;
        // What time alone changed meanwhile (a silent worker) is no stored event.
        if (interrupted) draw();
        interrupted = false;
      });
      source.addEventListener("alive", note);
      for (const type of ["stored", "changed"]) source.addEventListener(type, (event) => { note(event); draw(); });
      source.onerror = () => {
        interrupted = true;
        // The browser reconnects by itself after a broken connection, but gives up after a refusal.
        if (source?.readyState === EventSource.CLOSED) wait();
      };
    };
    const wait = () => {
      close();
      retry = setTimeout(ask, Math.min(60_000, 3000 * 2 ** failures++) * (0.5 + Math.random() / 2));
    };
    // An EventSource does not tell why it was refused.
    const ask = async () => {
      const request = new AbortController();
      const status = await fetch(url(), { signal: request.signal }).then((answer) => answer.status, () => 0);
      request.abort();
      if (stopped || document.hidden) return;
      if (status === 200) open();
      // Signed out: the page itself leads to the sign-in.
      else if (status === 401) router.refresh();
      else wait();
    };
    const show = () => {
      if (document.hidden) {
        interrupted = true;
        clearTimeout(silence);
        close();
      } else {
        // A tab that was hidden for long gets a moment to connect before it says that it cannot.
        waitForSilence(5000);
        if (!source) open();
      }
    };
    let stopped = false;
    if (!document.hidden) show();
    document.addEventListener("visibilitychange", show);
    return () => {
      stopped = true;
      close();
      clearTimeout(silence);
      clearTimeout(drawing);
      document.removeEventListener("visibilitychange", show);
    };
    // A page drawn again brings a newer `after`; the open stream is already past it.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [siteId]);
  // Always there: a screen reader announces a text that changes, not an element that appears together with it.
  return (
    <p role="status" data-disconnected={lostAt === null ? undefined : ""} className={lostAt === null ? "sr-only" : "text-sm text-destructive"}>
      {lostAt !== null && t("disconnected", { when: format.dateTime(lostAt, { weekday: "long", hour: "numeric", minute: "2-digit", timeZone }) })}
    </p>
  );
}
