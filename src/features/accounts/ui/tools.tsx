import { getFormatter, getTranslations } from "next-intl/server";
import Link from "next/link";
import { Fragment, type ReactNode, Suspense } from "react";
import { CopyField } from "@/components/copy-field";
import { Facts } from "@/components/facts";
import { Figure, FigureRow } from "@/components/figure";
import { Panel } from "@/components/panel";
import { StatusLine } from "@/components/status-line";
import { Button, buttonVariants } from "@/components/ui/button";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { modelOptions, money, usd } from "@/lib/metrics";
import { withoutQueryValues } from "@/platform/db/client";
import * as dataforseo from "@/platform/providers/dataforseo";
import type { Trouble } from "@/platform/providers/errors";
import { callbackAddress, googleConnection, type Way } from "@/platform/providers/google";
import * as openrouter from "@/platform/providers/openrouter";
import { reasonText } from "@/platform/providers/reasons";
import { skipToolsAction, type MeteredTool, type Tool } from "../actions/tools";
import { askOpenrouter, askTool } from "../tools";
import { DataforseoLogin } from "./dataforseo-form";
import { GoogleClient, GoogleKey } from "./google-form";
import { OpenrouterConnection } from "./openrouter-form";
import { ReadingLimit } from "./reading-limit";
import { ResumeToolButton } from "./row-button";

const KEYS_PAGE = { dataforseo: "https://app.dataforseo.com/api-access", openrouter: "https://openrouter.ai/settings/keys", google: "https://console.cloud.google.com/iam-admin/serviceaccounts" };
/** The provider refuses what is saved, so only another login or key helps. */
const REFUSED: Record<MeteredTool, string> = { dataforseo: "credentials_refused", openrouter: "key_refused" };
/** Pauses that end with a change in the form, and those that end at the provider or in either place. */
const IN_FORM = ["key_refused", "model_changed", "no_private_provider", "access_refused"];
const ADVISED = ["key_limit", "guardrail_budget", "workspace_budget", "no_credits", "access_refused", "no_private_provider", "model_changed"] as const;
const dataforseoNeeds = ({ from, paused }: dataforseo.Connection) => from === null || paused?.code === REFUSED.dataforseo;
const openrouterNeeds = ({ from, reading, paused }: openrouter.Connection) => from === null || reading === null || IN_FORM.includes(paused?.code ?? "");

/** What a tutorial can finish: the tools with a login or a key, and the OAuth client of Google. */
export type ConnectableTool = "dataforseo" | "openrouter" | "google_oauth";
/** `help`: what stands on top of a tool's panel. `except`: the one whose form is open elsewhere, so its panel is left out. */
type Slots = { help?: Partial<Record<ConnectableTool, ReactNode>>; except?: ConnectableTool };

/** The tools of the instance with their state and cost. Everybody sees it; only an admin changes anything. `modelCheck`: whether a model may be chosen for reading, which another feature finds out. */
export async function ToolsSettings({ admin, modelCheck, help, except }: { admin: boolean; modelCheck: ReactNode } & Slots) {
  return (
    <>
      {except !== "dataforseo" && <Dataforseo admin={admin} help={help?.dataforseo} />}
      {except !== "openrouter" && <Openrouter admin={admin} help={help?.openrouter} />}
      {modelCheck}
      <ReadingLimit admin={admin} />
      {except !== "google_oauth" && <Google admin={admin} help={help?.google_oauth} />}
      <ToolCosts tool="dataforseo" costs={dataforseo.monthCosts} />
      <ToolCosts tool="openrouter" costs={openrouter.monthCosts} />
    </>
  );
}

/** The first screen of a new instance: the same rows, and a way past them. */
export async function ConnectTools({ modelCheck, help, except }: { modelCheck: ReactNode } & Slots) {
  const [t, data, model, google] = await Promise.all([getTranslations("tools"), withoutQueryValues(dataforseo.connection()), withoutQueryValues(openrouter.connection()), withoutQueryValues(googleConnection())]);
  return (
    <>
      {except !== "dataforseo" && <Dataforseo admin help={help?.dataforseo} />}
      {except !== "openrouter" && <Openrouter admin help={help?.openrouter} />}
      {modelCheck}
      {except !== "google_oauth" && <Google admin help={help?.google_oauth} />}
      {data.from || model.from || google.account.from || google.client.from ? (
        // The next step is the tool that still needs something; without one it is the app.
        <Link href="/" className={buttonVariants({ variant: dataforseoNeeds(data) || openrouterNeeds(model) ? "secondary" : "default", className: "justify-self-start" })}>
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

async function ToolPanel({ tool, children }: { tool: Tool; children: ReactNode }) {
  const t = await getTranslations("tools");
  return (
    <Panel aria-label={t(`${tool}.name`)} title={t(`${tool}.name`)} description={t(`${tool}.purpose`)}>
      <div className="grid gap-5">{children}</div>
    </Panel>
  );
}

const keysLink = (tool: keyof typeof KEYS_PAGE) =>
  function KeysLink(chunks: ReactNode) {
    return (
      <a href={KEYS_PAGE[tool]} target="_blank" rel="noreferrer" className="underline underline-offset-4">
        {chunks}
      </a>
    );
  };

async function Where({ tool }: { tool: keyof typeof KEYS_PAGE }) {
  const t = await getTranslations("tools");
  return <p className="text-sm text-text-secondary">{t.rich(`${tool}.where`, { link: keysLink(tool) })}</p>;
}

async function AdminOnly() {
  return <p className="text-sm text-text-secondary">{(await getTranslations("tools"))("adminOnly")}</p>;
}

/** What the provider said a moment ago: still being asked, not asked, or its answer. */
type Check = "asking" | "not_asked" | { ok: true } | { ok: false; code: string };
type StatusProps = {
  tool: MeteredTool;
  state: Trouble & { from: "server" | "settings" | null; stored: { at: Date; by: string | null } | null };
  check: Check;
  admin: boolean;
  /** Nothing left to spend, in words. */
  empty?: ReactNode;
  /** What else stops it, and what is only good to know. */
  wrong?: ReactNode[];
  notes?: ReactNode[];
};

async function ToolStatus({ tool, state, check, admin, empty, wrong = [], notes = [] }: StatusProps) {
  const [t, format] = await Promise.all([getTranslations(), getFormatter()]);
  const when = (date: Date) => format.dateTime(date, { dateStyle: "medium", timeStyle: "short" });
  const reason = (code: string) => reasonText(t, code);
  if (!state.from)
    return (
      <div className="pl-4">
        <StatusLine tone={state.stored ? "error" : "neutral"} items={[t(`tools.${tool}.${state.stored ? "unreadable" : "missing"}`), state.stored && admin && t("tools.typeAgain")]} />
      </div>
    );
  const { paused, lastError } = state;
  const answered = typeof check === "object" ? check : null;
  const refused = answered && !answered.ok ? answered.code : null;
  const silent = refused === "no_answer";
  const stopped = [paused, empty, ...wrong].some(Boolean);
  const items = [
    paused && (
      <span key="paused" className="inline-flex flex-wrap items-center gap-x-3 gap-y-1.5">
        <span className="text-destructive">{t("tools.paused", { when: when(paused.at), reason: reason(paused.code) })}</span>
        {/* No taller than the line, as in the sentence of a site. */}
        {admin && <span className="@xl/main:-my-1.5"><ResumeToolButton tool={tool} code={paused.code} /></span>}
      </span>
    ),
    refused && refused !== paused?.code && <span key="refused" className={silent ? undefined : "text-destructive"}>{t("tools.notNow", { reason: reason(refused) })}</span>,
    empty && <span key="empty" className="text-destructive">{empty}</span>,
    ...wrong.map((text, i) => text && <span key={`wrong-${i}`} className="text-destructive">{text}</span>),
    state.from === "server" && [refused, paused?.code].includes(REFUSED[tool]) && t(`tools.${tool}.fixOnServer`),
    check === "asking" && t("tools.checking"),
    check === "not_asked" && t("tools.notChecked"),
    answered?.ok && !stopped && t("tools.works"),
    ...notes,
    state.from === "server" ? t(`tools.${tool}.fromServer`) : state.stored?.by ? t("tools.savedBy", { name: state.stored.by, date: when(state.stored.at) }) : t("tools.savedAt", { date: when(state.stored!.at) }),
    lastError && !paused && t("tools.lastError", { when: when(lastError.at), reason: reason(lastError.code) }),
  ];
  return (
    <div className="pl-4">
      <StatusLine tone={stopped || (refused && !silent) ? "error" : answered?.ok ? "ok" : silent ? "stale" : "neutral"} items={items} />
    </div>
  );
}

/** What a Google way is, in words: the two have no balance and nothing is asked of Google when the page opens. */
async function GoogleStatus({ tool, way, admin }: { tool: "google" | "google_oauth"; way: Way; admin: boolean }) {
  const [t, format] = await Promise.all([getTranslations("tools"), getFormatter()]);
  const date = way.stored && format.dateTime(way.stored.at, { dateStyle: "medium", timeStyle: "short" });
  // The address is enough, so a missing client is no trouble.
  if (tool === "google_oauth" && !way.from && !way.stored) return <p className="text-sm text-text-secondary">{t("google_oauth.missing")}</p>;
  const broken = way.from === "server" && !way.name;
  const items = broken
    ? [t("google.badServer")]
    : way.from
      ? [way.from === "server" ? t(`${tool}.fromServer`) : way.stored?.by ? t("savedBy", { name: way.stored.by, date: date! }) : t("savedAt", { date: date! })]
      : way.stored
        ? [t(`${tool}.unreadable`), admin && t("typeAgain")]
        : [t(`${tool}.missing`)];
  return (
    <div className="pl-4">
      <StatusLine tone={broken ? "error" : way.from ? "ok" : way.stored ? "error" : "neutral"} items={items} />
    </div>
  );
}

/** One row for both ways: the address of a service account, and under it the client for the button. */
async function Google({ admin, help }: { admin: boolean; help?: ReactNode }) {
  const [t, { account, client }] = await Promise.all([getTranslations("tools"), withoutQueryValues(googleConnection())]);
  return (
    <ToolPanel tool="google">
      <GoogleStatus tool="google" way={account} admin={admin} />
      {account.name && (
        <div className="grid gap-1.5">
          <p className="text-sm font-medium">{t("google.address")}</p>
          <CopyField value={account.name} label={t("google.address")} />
        </div>
      )}
      {account.from !== "server" && admin && (
        <>
          {!account.stored && <Where tool="google" />}
          <GoogleKey saved={account.stored !== null} attention={account.from === null} />
        </>
      )}
      <div className="grid gap-4">
        <div className="grid gap-1">
          <h3 className="text-sm font-medium">{t("google_oauth.name")}</h3>
          <p className="text-sm text-text-secondary">{t("google_oauth.purpose")}</p>
        </div>
        {help}
        <GoogleStatus tool="google_oauth" way={client} admin={admin} />
        {client.from !== "server" && admin && (
          <>
            <div className="grid gap-1.5">
              <p className="text-sm">{t("google_oauth.redirect")}</p>
              <CopyField value={callbackAddress()} label={t("google_oauth.redirect")} />
            </div>
            <ClientForm way={client} />
          </>
        )}
      </div>
      {!admin && !account.from && <AdminOnly />}
    </ToolPanel>
  );
}

const ClientForm = ({ way }: { way: Way }) => <GoogleClient saved={way.stored !== null} attention={way.stored !== null && way.from === null} />;

/** The state and the form of one tool without its panel, for the last step of its tutorial. */
export async function ToolConnect({ tool, admin }: { tool: ConnectableTool; admin: boolean }) {
  if (tool === "dataforseo") return <DataforseoBody admin={admin} />;
  if (tool === "openrouter") return <OpenrouterBody admin={admin} />;
  const { client } = await withoutQueryValues(googleConnection());
  return (
    <div className="grid gap-4">
      <GoogleStatus tool="google_oauth" way={client} admin={admin} />
      {client.from !== "server" && (admin ? <ClientForm way={client} /> : <AdminOnly />)}
    </div>
  );
}

async function Dataforseo({ admin, help }: { admin: boolean; help?: ReactNode }) {
  return (
    <ToolPanel tool="dataforseo">
      {help}
      <DataforseoBody admin={admin} />
    </ToolPanel>
  );
}

async function DataforseoBody({ admin }: { admin: boolean }) {
  const state = await withoutQueryValues(dataforseo.connection());
  return (
    <div className="grid gap-5">
      {/* What is stored is there at once; what the provider says now comes when it answers. No button before that: it would take the focus with it. */}
      <Suspense fallback={<DataforseoState state={state} check="asking" admin={false} />}>
        <DataforseoNow state={state} admin={admin} />
      </Suspense>
      {state.from !== "server" && admin && (
        <>
          {!state.stored && <Where tool="dataforseo" />}
          <DataforseoLogin saved={state.stored !== null} attention={dataforseoNeeds(state)} />
        </>
      )}
      {!admin && !state.from && <AdminOnly />}
    </div>
  );
}

async function DataforseoNow({ state, admin }: { state: dataforseo.Connection; admin: boolean }) {
  return <DataforseoState state={state} check={(state.from && (await withoutQueryValues(askTool()))) || "not_asked"} admin={admin} />;
}

async function DataforseoState({ state, check, admin }: { state: dataforseo.Connection; check: dataforseo.LoginCheck | "asking" | "not_asked"; admin: boolean }) {
  const [t, format] = await Promise.all([getTranslations(), getFormatter()]);
  const answer = typeof check === "object" ? check : null;
  // Read before the pause: a balance that is known now says more than one from yesterday.
  // One read with a login that is refused now may be of another account.
  const balance = answer?.ok ? answer.balance : answer?.code === REFUSED.dataforseo ? null : state.balance;
  const empty = balance !== null && balance.amount <= 0;
  const when = (date: Date) => format.dateTime(date, { dateStyle: "medium", timeStyle: "short" });
  return (
    <>
      <ToolStatus tool="dataforseo" state={state} check={check} admin={admin} empty={(empty || state.paused?.code === "no_balance") && t("tools.dataforseo.empty")} />
      {state.from && <Figure label={t("metrics.provider_balance.name")} value={balance && format.number(balance.amount, { ...usd, maximumFractionDigits: 2 })} note={balance ? `${t("tools.asOf", { when: when(balance.at) })}. ${t("metrics.provider_balance.what")}` : t("tools.balanceUnknown")} tone={empty ? "bad" : "neutral"} />}
    </>
  );
}

async function Openrouter({ admin, help }: { admin: boolean; help?: ReactNode }) {
  return (
    <ToolPanel tool="openrouter">
      {help}
      <OpenrouterBody admin={admin} />
    </ToolPanel>
  );
}

async function OpenrouterBody({ admin }: { admin: boolean }) {
  const [state, format] = await Promise.all([withoutQueryValues(openrouter.connection()), getFormatter()]);
  // Not awaited: the form is there before the list is.
  const list = admin ? openrouter.listModels() : null;
  const options = list?.then((models) => models && modelOptions(format, models));
  return (
    <div className="grid gap-5">
      <Suspense fallback={<OpenrouterState state={state} check="asking" models={null} admin={false} />}>
        <OpenrouterNow state={state} admin={admin} />
      </Suspense>
      {options && (
        <>
          {(!state.from || state.paused?.code === REFUSED.openrouter) && <Where tool="openrouter" />}
          <OpenrouterConnection
            saved={state.from === "server" ? state.reading !== null : state.stored?.key === true}
            removable={state.stored?.key === true}
            attention={openrouterNeeds(state)}
            from={state.from}
            reading={state.reading?.id ?? null}
            proposed={openrouter.DEFAULT_MODEL}
            writing={state.writing?.id ?? null}
            options={options}
          />
        </>
      )}
      {!admin && !state.from && <AdminOnly />}
    </div>
  );
}

async function OpenrouterNow({ state, admin }: { state: openrouter.Connection; admin: boolean }) {
  const [check, models] = state.from ? await Promise.all([withoutQueryValues(askOpenrouter()), openrouter.listModels()]) : [null, null];
  return <OpenrouterState state={state} check={check ?? "not_asked"} models={models} admin={admin} />;
}

async function OpenrouterState({ state, check, models, admin }: { state: openrouter.Connection; check: openrouter.KeyCheck | "asking" | "not_asked"; models: openrouter.ListedModel[] | null; admin: boolean }) {
  const [t, format] = await Promise.all([getTranslations(), getFormatter()]);
  const { reading, writing } = state;
  const answer = typeof check === "object" && check.ok ? check : null;
  const empty = answer !== null && answer.left !== null && answer.left <= 0;
  const chosen = [reading, writing].filter((model) => model !== null);
  const listed = (id: string) => models?.find((model) => model.id === id);
  const price = (amount: number) => money(format, amount);
  const name = (model: openrouter.Model) => listed(model.id)?.name ?? model.id;
  const paused = ADVISED.find((code) => code === state.paused?.code);
  const link = keysLink("openrouter");
  // What to do is for those who can do it.
  const advice = (code: (typeof ADVISED)[number]) => admin && <Fragment key="advice"> {t.rich(`tools.openrouter.advice.${code}`, { link })}</Fragment>;
  const about = (model: openrouter.Model) => {
    const found = listed(model.id);
    return found ? t("tools.openrouter.modelPrice", { name: found.name, in: price(found.priceIn), out: price(found.priceOut) }) : model.id;
  };
  return (
    <>
      <ToolStatus
        tool="openrouter"
        // Models alone are no connection.
        state={{ ...state, stored: state.from || state.stored?.key ? state.stored : null }}
        check={check}
        admin={admin}
        empty={paused ? advice(paused) : empty && <>{t("tools.openrouter.empty")}{advice("key_limit")}</>}
        wrong={[!reading && t("tools.openrouter.noModel"), ...chosen.map((model) => models && !listed(model.id) && <>{t("tools.openrouter.modelGone", { model: model.id })}{admin && ` ${t("tools.openrouter.chooseAnother")}`}</>)]}
        notes={[
          ...chosen.map((model) => {
            const expires = (listed(model.id) ?? model).expires;
            return expires && t("tools.openrouter.modelLeaves", { model: name(model), date: format.dateTime(new Date(expires), { dateStyle: "long", timeZone: "UTC" }) });
          }),
          check !== "asking" && state.from && !models && t("tools.openrouter.listUnreadable"),
        ]}
      />
      {state.from && (
        <>
          {reading && (
            <Facts
              items={[
                { key: "reading", label: t("tools.openrouter.reading"), value: about(reading) },
                { key: "writing", label: t("tools.openrouter.writing"), value: writing ? about(writing) : t("tools.openrouter.same") },
              ]}
            />
          )}
          <Figure
            label={t("metrics.key_limit_left.name")}
            value={answer && (answer.left === null ? t("tools.openrouter.noLimit") : money(format, answer.left))}
            note={
              answer ? (
                <>
                  {t("tools.asOf", { when: format.dateTime(new Date(), { dateStyle: "medium", timeStyle: "short" }) })}. {answer.left !== null ? t("metrics.key_limit_left.what") : admin ? t.rich("tools.openrouter.setLimit", { link }) : t("tools.openrouter.mayAll")}
                </>
              ) : (
                t(check === "asking" ? "tools.checking" : "tools.openrouter.limitUnknown")
              )
            }
            tone={empty ? "bad" : "neutral"}
          />
        </>
      )}
    </>
  );
}

async function ToolCosts({ tool, costs: read }: { tool: MeteredTool; costs: typeof dataforseo.monthCosts }) {
  const [t, format, costs] = await Promise.all([getTranslations(), getFormatter(), withoutQueryValues(read())]);
  const title = t("tools.costs", { name: t(`tools.${tool}.name`) });
  const amount = (cost: string | null) => (cost === null ? t("tools.noData") : money(format, Number(cost)));
  const calls = costs.sites.reduce((sum, site) => sum + site.calls, 0);
  const since = t("tools.since", { date: format.dateTime(costs.since, { dateStyle: "long", timeZone: "Europe/Warsaw" }) });
  return (
    <Panel variant="plain" aria-label={title} title={title} description={t("metrics.provider_cost.what")}>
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
