"use client";

import { useFormatter, useTranslations } from "next-intl";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import { Field } from "@/components/field";
import { FormMessage } from "@/components/form-message";
import { TideProgress } from "@/components/tide-progress";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import type { Own } from "@/lib/own-address";
import { type Counts, FileProblem, readLog } from "../read-file";
import { NotSent, sendPart } from "../send";
import { SKIPS } from "../sift";

const [FILES, OWN] = ["log-files", "log-own"];
const SUMS = ["added", "known", "limited", "verified", "unverified", "spoofed"] as const;
type Sums = Record<(typeof SUMS)[number], number>;
type Outcome = { name: string; sums: Sums } & ({ counts: Counts } | { problem: string; sample: string[] });

const hasVisits = ({ sums }: Outcome) => sums.added + sums.known > 0;

/** Reads logs in this browser and sends only the lines of bots. */
export function UploadForm({ siteId, own, site, timeZone }: { siteId: string; own: Own; site: string; timeZone: string }) {
  const [t, format, router] = [useTranslations("botLogs.upload"), useFormatter(), useRouter()];
  const [isOver, setIsOver] = useState(false);
  const [error, setError] = useState<{ field: string; text: string }>();
  const [progress, setProgress] = useState<{ name: string; read: number; of: number }>();
  const [outcomes, setOutcomes] = useState<Outcome[]>([]);
  const form = useRef<HTMLFormElement>(null);

  const isReading = !!progress;
  useEffect(() => {
    if (!isReading) return;
    const unload = (event: BeforeUnloadEvent) => event.preventDefault();
    addEventListener("beforeunload", unload);
    return () => removeEventListener("beforeunload", unload);
  }, [isReading]);

  const refuse = (field: string, text: string) => {
    setError({ field, text });
    document.getElementById(field)?.focus();
  };
  async function submit(files: File[], isOwn: boolean) {
    if (progress) return;
    setError(undefined);
    if (!files.length) return refuse(FILES, t("noFile"));
    if (!isOwn) return refuse(OWN, t("confirmFirst"));
    setOutcomes([]);
    const of = files.reduce((sum, { size }) => sum + size, 0);
    let [read, shown, isWhole, isSignedIn] = [0, 0, true, true];
    for (const file of files) {
      const sums = Object.fromEntries(SUMS.map((key) => [key, 0])) as Sums;
      setProgress({ name: file.name, read, of });
      const outcome = await readLog(file, {
        own,
        zone: timeZone,
        send: async (part) => {
          const stored = await sendPart(siteId, part);
          for (const key of SUMS) sums[key] += stored[key];
        },
        onRead: (bytes) => {
          read += bytes;
          // A large file comes in thousands of pieces.
          if (Date.now() - shown < 200) return;
          shown = Date.now();
          setProgress({ name: file.name, read, of });
        },
      }).then(
        (counts) => ({ counts }),
        (failure: unknown) => ({ problem: failure instanceof FileProblem || failure instanceof NotSent ? failure.code : "failed", sample: failure instanceof FileProblem ? failure.sample : [] }),
      );
      setOutcomes((all) => [...all, { name: file.name, sums, ...outcome }]);
      if ("counts" in outcome) continue;
      isWhole = false;
      isSignedIn = outcome.problem !== "signed_out";
      if (!isSignedIn) break;
    }
    setProgress(undefined);
    // What did not go through stays chosen, to be read again.
    if (isWhole) form.current?.reset();
    // Without a session it would leave for the sign-in page before anyone reads why.
    if (isSignedIn) router.refresh();
  }
  const megabytes = (bytes: number) => format.number(bytes / 1_000_000, { style: "unit", unit: "megabyte", maximumFractionDigits: 1 });
  const list = (parts: (string | false)[]) => parts.filter(Boolean).join(" ");
  return (
    <form
      ref={form}
      method="post"
      className="grid max-w-md gap-4"
      noValidate
      onSubmit={(event) => {
        event.preventDefault();
        const data = new FormData(event.currentTarget);
        void submit(data.getAll("files").filter((one): one is File => one instanceof File && one.name !== ""), data.get("own") === "on");
      }}
    >
      <div
        className={`border border-dashed p-5 ${isOver ? "border-foreground bg-secondary" : "border-input"}`}
        onDragOver={(event) => {
          event.preventDefault();
          setIsOver(true);
        }}
        onDragLeave={() => setIsOver(false)}
        onDrop={(event) => {
          event.preventDefault();
          setIsOver(false);
          if (event.dataTransfer.files.length) (document.getElementById(FILES) as HTMLInputElement).files = event.dataTransfer.files;
          setError(undefined);
        }}
      >
        {/* No `accept`: rotated logs end with a number or a date. */}
        <Field id={FILES} name="files" type="file" multiple label={t("files")} help={t("filesHelp")} error={error?.field === FILES ? error.text : undefined} onChange={() => setError(undefined)} />
      </div>
      <label className="flex min-h-11 cursor-pointer items-start gap-3 text-sm">
        <Checkbox id={OWN} name="own" className="mt-0.5" aria-invalid={error?.field === OWN || undefined} aria-describedby={error?.field === OWN ? "log-own-error" : undefined} />
        <span className="min-w-0 [overflow-wrap:anywhere]">{t("own", { site })}</span>
      </label>
      <div id="log-own-error" className="contents"><FormMessage error={error?.field === OWN ? error.text : undefined} /></div>
      <div>
        <Button type="submit" variant="secondary" pending={!!progress} pendingLabel={t("reading")}>{t("submit")}</Button>
      </div>
      {/* The bar tells a screen reader how far it is; the changing figure would be read out without end. */}
      <TideProgress active={!!progress} label={progress ? t("readingFile", { name: progress.name }) : ""} value={progress?.read} of={progress?.of} figure={progress && <span aria-hidden="true">{t("progress", { read: megabytes(progress.read), of: megabytes(progress.of) })}</span>} expect={t("stay")} />
      <ul aria-live="polite" className="grid gap-4 text-sm empty:sr-only" data-testid="log-outcomes">
        {outcomes.map((one, i) => (
          <li key={i} className="grid gap-1 [overflow-wrap:anywhere]">
            <span className="font-medium">{one.name}</span>
            <Badge variant={"counts" in one ? "success" : hasVisits(one) ? "warning" : "danger"}>{t("counts" in one ? "done" : hasVisits(one) ? "partlyDone" : "notDone")}</Badge>
            {"problem" in one ? (
              <>
                <span className="text-destructive">{t(`problems.${one.problem}`)}{one.sums.added > 0 && ` ${t("partly", { count: one.sums.added })}`}</span>
                {one.sample.length > 0 && <span className="text-text-secondary">{t("sample")}</span>}
                {one.sample.map((line, at) => <code key={at} className="block text-xs">{line}</code>)}
              </>
            ) : (
              <>
                <span>{t("read", { read: one.counts.read, bots: one.counts.bots })} {one.counts.bots > 0 ? list([t("stored", { added: one.sums.added }), one.sums.known > 0 && t("known", { count: one.sums.known })]) : t("noBots")}</span>
                {one.counts.hostless > 0 && <span className="text-text-secondary">{t("hostless", { count: one.counts.hostless, site })}</span>}
                {one.sums.added > 0 && !one.sums.verified && <span className="text-warning">{t("unconfirmed", { count: one.sums.added })}</span>}
                {one.sums.verified > 0 && <span className="text-text-secondary">{t("verdicts", { verified: one.sums.verified, unverified: one.sums.unverified, spoofed: one.sums.spoofed })}</span>}
                <span className="text-text-secondary empty:hidden">{list([...SKIPS.map((key) => one.counts[key] > 0 && t(`skipped.${key}`, { count: one.counts[key] })), one.sums.limited > 0 && t("skipped.limited", { count: one.sums.limited })])}</span>
              </>
            )}
          </li>
        ))}
      </ul>
      {!progress && outcomes.some(hasVisits) && <p className="text-sm">{t("next")} <Link href={`/sites/${siteId}/traffic?part=bots#bots`} className="underline underline-offset-4">{t("toTraffic")}</Link></p>}
    </form>
  );
}
