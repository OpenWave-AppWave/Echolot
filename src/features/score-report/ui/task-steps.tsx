import type { ReactNode } from "react";
import { CopyField } from "@/components/copy-field";
import { Facts } from "@/components/facts";
import { buttonVariants } from "@/components/ui/button";
import { detailsIn } from "@/features/site-audit";
import { reasonText } from "@/platform/providers/reasons";
import type { Checked } from "../check";
import { foundName, type Guide, type T, type Words } from "./guide-text";
import { CopyTask } from "./task-actions";

// What a person does with an open task: the three steps of their own, or the request for somebody else.

export const factOf = ({ key, label, value, lang }: { key: string; label: string; value: string | string[]; lang?: string }) => ({ key, label, wide: Array.isArray(value), value: Array.isArray(value) ? <ul className="grid gap-1" lang={lang}>{value.map((one, i) => <li key={`${one} ${i}`}>{one}</li>)}</ul> : value });

function Step({ number, title, children }: { number: number; title: string; children: ReactNode }) {
  return (
    <li className="grid grid-cols-[1.5rem_minmax(0,1fr)] gap-x-3">
      <span aria-hidden="true" className="text-base text-muted-foreground tabular-nums">{number}</span>
      <div className="grid min-w-0 justify-items-start gap-3 text-sm [overflow-wrap:anywhere]">
        <h3 className="text-base font-medium">{title}</h3>
        {children}
      </div>
    </li>
  );
}

/** Copy, put it in its place, check. `places`: the pages and panels that open in a new tab; `more`: the pages without a button. */
export function OwnSteps({ guide, places, more, help, ask, sentence, check, t }: { guide: Guide; places: { href: string; label: string }[]; more: number; help?: ReactNode; ask: ReactNode; sentence: string; check: ReactNode; t: T }) {
  const { copy } = guide;
  return (
    <ol className="grid gap-10">
      <Step number={1} title={copy ? t(`tasks.step.copy.${copy.kind}`) : t("tasks.step.change")}>
        {copy ? copy.values.map(({ label, name, value }) => (
          <div key={`${label} ${value}`} className="grid w-full min-w-0 gap-1">
            {name && <p className="text-xs text-muted-foreground">{label}</p>}
            <CopyField label={label} value={value} />
          </div>
        )) : <p className="max-w-[56ch]">{guide.what}</p>}
        {guide.found.length > 0 && <ul className="grid max-w-[56ch] gap-1">{guide.found.map((line) => <li key={line}>{line}</li>)}</ul>}
        {ask}
      </Step>
      <Step number={2} title={t(copy ? "tasks.step.where" : "tasks.step.whereChange")}>
        <ol className="grid max-w-[56ch] list-[lower-alpha] gap-2 pl-5 marker:text-muted-foreground">{guide.where.map((step) => <li key={step}>{step}</li>)}</ol>
        {places.length > 0 && (
          <div className="flex max-w-full flex-wrap gap-2">
            {places.map(({ href, label }) => (
              <a key={href} href={href} target="_blank" rel="noopener noreferrer" className={buttonVariants({ variant: "secondary" })}><span className="block max-w-60 truncate">{label}</span><span className="sr-only"> ({t("register.newTab")})</span></a>
            ))}
          </div>
        )}
        {more > 0 && <p className="text-text-secondary">{t("tasks.open.more", { count: more })}</p>}
        {help}
      </Step>
      <Step number={3} title={t("tasks.check")}>
        <p className="max-w-[56ch]">{sentence}</p>
        {check}
      </Step>
    </ol>
  );
}

/** The request for whoever makes the change, shown as it will be sent. `brief`: the whole task for a coding agent. */
export function Request({ message, brief, ask, sentence, check, t }: { message: string; brief: string; ask: ReactNode; sentence: string; check: ReactNode; t: T }) {
  return (
    <section className="grid min-w-0 justify-items-start gap-4 text-sm">
      <h3 className="text-base font-medium">{t("tasks.send.title")}</h3>
      {ask}
      <p className="w-full max-w-[56ch] border border-border p-4 whitespace-pre-wrap [overflow-wrap:anywhere]" data-testid="task-message">{message}</p>
      <div className="flex flex-wrap gap-2">
        <CopyTask text={message} label={t("tasks.actions.copyMessage")} variant="default" />
        <CopyTask text={brief} label={t("tasks.actions.copyClaude")} />
      </div>
      <p className="max-w-[56ch] text-text-secondary">{sentence}</p>
      {check}
    </section>
  );
}

/** What the last look at the website saw. */
export function LastCheck({ result: { outcome, isDone, why, asked, at, still, later, left }, words }: { result: Checked; words: Words }) {
  const { t, format, language, timeZone } = words;
  const names = (codes: { code: string }[]) => format.list([...new Set(codes.map(({ code }) => foundName({ code, details: {} }, t)))]);
  const [next, own] = [later.filter(({ by }) => by === "next_measurement"), later.filter(({ by }) => by === "person")];
  const when = format.dateTime(new Date(at), { dateStyle: "medium", timeStyle: "short", timeZone });
  return (
    <>
      <p className="font-medium">
        {outcome === "seen" ? (isDone ? t("tasks.checked.seen") : t("tasks.checked.seenHere", { pages: format.list(left.map((one) => (one === "/" ? t("audit.home") : one))) })) : outcome === "still" ? t("tasks.checked.still") : t("tasks.checked.unread", { why: reasonText(t, why) })}
      </p>
      {outcome === "still" && (
        <ul className="grid gap-3 [overflow-wrap:anywhere]">
          {still.map(({ code, details }, i) => {
            const seen = detailsIn({ code, details }, { t, format, language });
            const count = seen.reduce((sum, { value }) => sum + (Array.isArray(value) ? value.length : 1), 0);
            return (
              <li key={`${code}-${i}`} className="grid gap-1">
                <span>{foundName({ code, details }, t)}</span>
                {seen.length > 0 && (
                  <details>
                    <summary className="w-fit cursor-pointer py-1 text-text-secondary">{t("tasks.folded.seen", { count })}</summary>
                    <Facts className="pt-2" items={seen.map(factOf)} />
                  </details>
                )}
              </li>
            );
          })}
        </ul>
      )}
      {next.length > 0 && <p className="max-w-[56ch] text-text-secondary">{t("tasks.checked.later", { list: names(next) })}</p>}
      {own.length > 0 && <p className="max-w-[56ch] text-text-secondary">{t("tasks.checked.person", { list: names(own) })}</p>}
      <p className="text-xs text-muted-foreground [overflow-wrap:anywhere]">{asked ? t("tasks.checked.at", { when, what: asked }) : t("tasks.checked.atHome", { when })}</p>
    </>
  );
}
