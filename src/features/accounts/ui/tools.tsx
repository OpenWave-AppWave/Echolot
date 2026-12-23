import { getFormatter, getTranslations } from "next-intl/server";
import Link from "next/link";
import { type ReactNode, Suspense } from "react";
import { Figure, FigureRow } from "@/components/figure";
import { Panel } from "@/components/panel";
import { StatusLine } from "@/components/status-line";
import { Button, buttonVariants } from "@/components/ui/button";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { usd } from "@/lib/metrics";
import { withoutQueryValues } from "@/platform/db/client";
import { reasonText } from "@/platform/providers/reasons";
import { connection, type Connection, type LoginCheck, monthCosts } from "@/platform/providers/dataforseo";
import { skipToolsAction } from "../actions/tools";
import { askTool } from "../tools";
import { DataforseoLogin } from "./dataforseo-form";
import { ResumeToolButton } from "./row-button";

const KEYS_PAGE = "https://app.dataforseo.com/api-access";

/** The tools of the instance with their state and cost. Everybody sees it; only an admin changes anything. */
export async function ToolsSettings({ admin }: { admin: boolean }) {
  return (
    <>
      <Dataforseo admin={admin} />
      <DataforseoCosts />
    </>
  );
}

/** The first screen of a new instance: the same rows, and a way past them. */
export async function ConnectTools() {
  const [t, { from, paused }] = await Promise.all([getTranslations("tools"), withoutQueryValues(connection())]);
  return (
    <>
      <Dataforseo admin />
      {from ? (
        <Link href="/" className={buttonVariants({ variant: paused?.code === "credentials_refused" ? "secondary" : "default", className: "justify-self-start" })}>
          {t("goOn")}
        </Link>
      ) : (
        <form action={skipToolsAction} className="flex flex-wrap items-center gap-x-4 gap-y-2">
          <Button type="submit" variant="secondary">
            {t("skip")}
          </Button>
          <p className="text-sm text-text-secondary">{t("skipHelp")}</p>
        </form>
      )}
    </>
  );
}

async function Dataforseo({ admin }: { admin: boolean }) {
  const [t, state] = await Promise.all([getTranslations("tools"), withoutQueryValues(connection())]);
  const link = (chunks: ReactNode) => (
    <a href={KEYS_PAGE} target="_blank" rel="noreferrer" className="underline underline-offset-4">
      {chunks}
    </a>
  );
  return (
    <Panel aria-label={t("dataforseo.name")} title={t("dataforseo.name")} description={t("dataforseo.purpose")}>
      <div className="grid gap-5">
        {/* What is stored is there at once; what the provider says now comes when it answers. No button before that: it would take the focus with it. */}
        <Suspense fallback={<State state={state} check={state.from ? "asking" : null} admin={false} />}>
          <StateNow state={state} admin={admin} />
        </Suspense>
        {state.from !== "server" && admin && (
          <>
            {!state.stored && <p className="text-sm text-text-secondary">{t.rich("dataforseo.where", { link })}</p>}
            <DataforseoLogin saved={state.stored !== null} attention={state.from === null || state.paused?.code === "credentials_refused"} />
          </>
        )}
        {!admin && !state.from && <p className="text-sm text-text-secondary">{t("adminOnly")}</p>}
      </div>
    </Panel>
  );
}

async function StateNow({ state, admin }: { state: Connection; admin: boolean }) {
  return <State state={state} check={state.from ? await withoutQueryValues(askTool()) : null} admin={admin} />;
}

async function State({ state, check, admin }: { state: Connection; check: LoginCheck | "asking" | null; admin: boolean }) {
  const [t, format] = await Promise.all([getTranslations(), getFormatter()]);
  const when = (date: Date) => format.dateTime(date, { dateStyle: "medium", timeStyle: "short" });
  const reason = (code: string) => reasonText(t, code);
  if (!state.from)
    return (
      <div className="pl-4">
        <StatusLine tone={state.stored ? "error" : "stale"} items={[t(state.stored ? "tools.unreadable" : "tools.dataforseo.missing"), state.stored && admin && t("tools.typeAgain")]} />
      </div>
    );
  const { paused, lastError } = state;
  const answer = check === "asking" ? null : check;
  const refused = answer && !answer.ok ? answer.code : null;
  // Read before the pause: a balance that is known now says more than one from yesterday.
  // One read with a login that is refused now may be of another account.
  const balance = answer?.ok ? answer.balance : refused === "credentials_refused" ? null : state.balance;
  const empty = balance !== null && balance.amount <= 0;
  const origin = state.from === "server" ? t("tools.fromServer") : state.stored?.by ? t("tools.savedBy", { name: state.stored.by, date: when(state.stored.at) }) : t("tools.savedAt", { date: when(state.stored!.at) });
  const items = [
    paused && (
      <span key="paused" className="inline-flex flex-wrap items-center gap-x-3 gap-y-1.5">
        <span className="text-destructive">{t("tools.paused", { when: when(paused.at), reason: reason(paused.code) })}</span>
        {/* No taller than the line, as in the sentence of a site. */}
        {admin && <span className="@xl/main:-my-1.5"><ResumeToolButton code={paused.code} /></span>}
      </span>
    ),
    refused && refused !== paused?.code && <span key="refused" className={refused === "no_answer" ? undefined : "text-destructive"}>{t("tools.notNow", { reason: reason(refused) })}</span>,
    (empty || paused?.code === "no_balance") && <span key="empty" className="text-destructive">{t("tools.dataforseo.empty")}</span>,
    state.from === "server" && [refused, paused?.code].includes("credentials_refused") && t("tools.fixOnServer"),
    check === "asking" && t("tools.checking"),
    check === null && t("tools.notChecked"),
    answer?.ok && !paused && !empty && t("tools.works"),
    origin,
    lastError && !paused && t("tools.lastError", { when: when(lastError.at), reason: reason(lastError.code) }),
  ];
  return (
    <div className="grid gap-5">
      <div className="pl-4">
        <StatusLine tone={paused || empty || (refused && refused !== "no_answer") ? "error" : answer?.ok ? "ok" : "stale"} items={items} />
      </div>
      <Figure label={t("metrics.provider_balance.name")} value={balance && format.number(balance.amount, { ...usd, maximumFractionDigits: 2 })} note={balance ? `${t("tools.asOf", { when: when(balance.at) })}. ${t("metrics.provider_balance.what")}` : t("tools.balanceUnknown")} tone={empty ? "bad" : "neutral"} />
    </div>
  );
}

async function DataforseoCosts() {
  const [t, format, costs] = await Promise.all([getTranslations(), getFormatter(), withoutQueryValues(monthCosts())]);
  const amount = (cost: string | null) => (cost === null ? t("tools.noData") : format.number(Number(cost), usd));
  const calls = costs.sites.reduce((sum, site) => sum + site.calls, 0);
  const since = t("tools.since", { date: format.dateTime(costs.since, { dateStyle: "long", timeZone: "Europe/Warsaw" }) });
  return (
    <Panel variant="plain" aria-label={t("tools.costs")} title={t("tools.costs")} description={t("metrics.provider_cost.what")}>
      {calls === 0 ? (
        <p className="text-sm text-text-secondary">{t("tools.noCosts")}</p>
      ) : (
        <div className="grid gap-5">
          <FigureRow>
            <Figure label={t("metrics.provider_cost.name")} value={amount(costs.total)} note={costs.complete ? since : `${since} ${t("tools.incomplete")}`} />
          </FigureRow>
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>{t("tools.site")}</TableHead>
                <TableHead className="text-right">{t("metrics.provider_calls.name")}</TableHead>
                <TableHead className="text-right">{t("tools.cost")}</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {costs.sites.map((site) => (
                <TableRow key={site.siteId ?? "none"}>
                  <TableCell className="font-medium whitespace-normal [overflow-wrap:anywhere]">{site.brand ?? t("tools.noSite")}</TableCell>
                  <TableCell className="text-right tabular-nums">{format.number(site.calls)}</TableCell>
                  <TableCell className="text-right tabular-nums">{amount(site.cost)}{site.unknown > 0 && site.cost !== null && ` ${t("tools.partly")}`}</TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </div>
      )}
    </Panel>
  );
}
