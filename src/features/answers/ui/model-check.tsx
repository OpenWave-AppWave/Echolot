import { getFormatter, getTranslations } from "next-intl/server";
import { Suspense } from "react";
import { Facts } from "@/components/facts";
import { Panel } from "@/components/panel";
import { StatusLine } from "@/components/status-line";
import { money, usd } from "@/lib/metrics";
import { withoutQueryValues } from "@/platform/db/client";
import { connection, DEFAULT_MODEL, latestCheck, listModels } from "@/platform/providers/openrouter";
import { reasonText } from "@/platform/providers/reasons";
import { DECISIVE, ENOUGH, newestCheck } from "../analysis/model-check";
import { LookAgain, ModelCheckForm } from "./model-check-form";

/** How well a model reads next to a person, and the way to check another one. Everybody sees the result; only an admin starts a check. */
export async function ModelCheck({ admin }: { admin: boolean }) {
  const [t, format, { from, reading }, check] = await Promise.all([getTranslations(), getFormatter(), withoutQueryValues(connection()), withoutQueryValues(newestCheck())]);
  // Without a key nothing can be checked: the form above says what comes first.
  if (!from && !check) return null;
  const isUnchecked = !!reading && !(await withoutQueryValues(latestCheck(reading)));
  const isRunning = check?.state === "running";
  const when = (date: Date) => format.dateTime(date, { dateStyle: "medium", timeStyle: "short" });
  const share = (part: number) => format.number(part, { style: "percent" });
  // Rounded down: 89.9% is not the 90% that is needed.
  const agreed = ({ job, agreed, of }: { job: string; agreed: number; of: number }) =>
    t(DECISIVE.includes(job) ? "modelCheck.agreedOfNeeded" : "modelCheck.agreed", { agreed, of, share: share(Math.floor((agreed / of) * 100) / 100), needed: share(ENOUGH) });
  const said = check && {
    running: () => t("modelCheck.running", { when: when(check.startedAt) }),
    failed: () => t("modelCheck.unfinished", { reason: reasonText(t, check.code) }),
    done: () => t(check.enough ? "modelCheck.passed" : "modelCheck.failed"),
  }[check.state]();
  return (
    <Panel aria-label={t("modelCheck.title")} title={t("modelCheck.title")} description={t("modelCheck.help")}>
      <div className="grid gap-5">
        {(said || isUnchecked) && (
          <div className="pl-4" role="status">
            <StatusLine tone={check && !isRunning && !check.enough ? "error" : isUnchecked ? "stale" : "ok"} items={[said, isUnchecked && t("modelCheck.notChecked")]} />
          </div>
        )}
        {isRunning && <LookAgain />}
        {check && (
          <Facts
            items={[
              { key: "model", label: t("modelCheck.model"), value: check.model },
              ...(check.result?.scores.map((score) => ({ key: score.job, label: t(`modelCheck.jobs.${score.job}`), value: agreed(score) })) ?? []),
              ...(isRunning ? [] : [{ key: "cost", label: t("tools.cost"), value: check.cost === null ? t("tools.noData") : money(format, Number(check.cost)) }]),
              { key: "prompt", label: t("modelCheck.prompt"), value: String(check.promptVersion) },
              ...(check.endedAt ? [{ key: "ended", label: t("modelCheck.ended"), value: when(check.endedAt) }] : []),
            ]}
          />
        )}
        {admin && from && !isRunning && (
          <Suspense fallback={<p className="text-sm text-text-secondary">{t("tools.openrouter.loadingList")}</p>}>
            <Start proposed={reading?.id ?? DEFAULT_MODEL} />
          </Suspense>
        )}
      </div>
    </Panel>
  );
}

async function Start({ proposed }: { proposed: string }) {
  const [t, format, models] = await Promise.all([getTranslations("tools.openrouter"), getFormatter(), listModels()]);
  if (!models) return <p className="text-sm text-text-secondary">{t("listUnreadable")}</p>;
  const amount = (value: number) => format.number(value, { minimumFractionDigits: 2, maximumFractionDigits: 4 });
  return <ModelCheckForm proposed={proposed} options={models.map(({ id, name, priceIn, priceOut }) => ({ value: id, label: name, hint: `${amount(priceIn)} / ${format.number(priceOut, usd)}` }))} />;
}
