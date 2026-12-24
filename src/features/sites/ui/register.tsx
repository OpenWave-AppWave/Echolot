import Link from "next/link";
import { Badge } from "@/components/ui/badge";
import { EmptyState } from "@/components/empty-state";
import { Panel } from "@/components/panel";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { withoutQueryValues } from "@/platform/db/client";
import { registerOf } from "../recognition/facts";
import { NextStep, type TaskStep } from "./next-step";
import { AddFact, FactActions, OwnerQuestions } from "./register-forms";
import { sitePage } from "./site-parts";

const cell = "h-auto min-w-0 align-top whitespace-normal [overflow-wrap:anywhere] @max-3xl:block";

type Side = { value: string; address: string | null; read: boolean };

/** What the app knows about the firm: each fact with its source, what does not agree, and what to ask the owner. */
export async function Register({ id, task }: { id: string; task: TaskStep }) {
  const { site, words: { t, format } } = await sitePage(id);
  const { facts, findings, questions, read, all } = await withoutQueryValues(registerOf(id));
  /** The name of a page, which opens its sheet. */
  const pageLink = (address: string) => <Link href={`/sites/${id}/settings/facts?${new URLSearchParams({ page: address })}`} scroll={false} className="underline underline-offset-4 [overflow-wrap:anywhere]">{address === "/" ? t("audit.home") : address}</Link>;
  const said = ({ state, values, more, missing }: (typeof questions)[number]) => {
    if (state === "ask") return [];
    if (state !== "answered") return [state === "not_found" ? t("owner.notFound", { count: all }) : t("owner.notChecked", { read, all })];
    return [t("owner.siteSays", { values: values.join("; ") }), more > 0 && t("owner.more", { count: more }), missing.length > 0 && t("owner.missing", { what: format.list(missing.map((type) => t(`register.types.${type}`))) })].filter((one) => one !== false);
  };
  const list = questions.map((one, i) => [`${i + 1}. ${t(`owner.questions.${one.key}`)}`, ...said(one).map((line) => `   ${line}`)].join("\n"));
  return (
    <div className="grid w-full max-w-work min-w-0 gap-10">
      <NextStep site={site} t={t} task={task} quiet />
      {findings.length > 0 && (
        <Panel variant="plain" title={t("register.contradictions", { count: findings.length })} description={t("register.contradictionsHelp")}>
          <ul className="grid gap-4" data-testid="contradictions">
            {findings.map(({ id: key, code, details, evidence }) => {
              const { subject, sides } = details as { subject: string | null; sides: Side[] };
              return (
                <li key={key} className="grid gap-1 text-sm">
                  <span className="flex flex-wrap items-center gap-x-3 gap-y-1">
                    <Badge variant={evidence === "confirmed" ? "warning" : "neutral"}>{t(evidence === "confirmed" ? "register.differs" : "register.toCheck")}</Badge>
                    <span className="font-medium">{t(`register.codes.${code as "price_differs"}`, { subject: subject ?? "" })}</span>
                  </span>
                  <ul className="grid gap-1 text-text-secondary [overflow-wrap:anywhere]">
                    {sides.map(({ value, address, read: seen }, i) => (
                      <li key={i}>
                        {value} {address ? pageLink(address) : t("register.inData")}
                        {!seen && <> {t("register.notNow")}</>}
                      </li>
                    ))}
                  </ul>
                </li>
              );
            })}
          </ul>
        </Panel>
      )}
      <Panel variant="plain" title={t("register.title", { count: facts.length })} description={t("register.help")}>
        {facts.length === 0 ? (
          <EmptyState compact headingLevel={3} title={t("register.empty")} description={t("register.emptyHelp")} />
        ) : (
          <Table role="table" className="@3xl:table-fixed" aria-label={t("register.title", { count: facts.length })}>
            {/* Narrow: a fact is one block, its parts under each other. The roles keep it a table for a screen reader. */}
            <TableHeader className="@max-3xl:hidden">
              <TableRow>
                <TableHead>{t("register.fact")}</TableHead>
                <TableHead className="w-60">{t("register.source")}</TableHead>
                <TableHead className="w-76 @5xl:w-108">{t("register.state")}</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody role="rowgroup" className="@max-3xl:block">
              {facts.map((one) => {
                const name = [one.subject, one.value].filter(Boolean).join(": ");
                return (
                  <TableRow key={one.id} role="row" className="@max-3xl:grid @max-3xl:py-1.5">
                    <TableCell role="cell" className={cell}>
                      <span className="text-xs text-muted-foreground">{t(`register.types.${one.type}`)}</span>
                      <p className="font-medium">{name}</p>
                      {one.quote && one.quote !== one.value && <p className="text-text-secondary">{t("register.quote", { quote: one.quote })}</p>}
                    </TableCell>
                    <TableCell role="cell" className={cell}>
                      {one.addresses.length ? (
                        <>
                          {pageLink(one.addresses[0])}
                          {one.addresses.length > 1 && <p className="text-xs text-muted-foreground">{t.rich("register.alsoOn", { pages: () => format.list(one.addresses.slice(1).map((address) => <span key={address}>{pageLink(address)}</span>)) })}</p>}
                        </>
                      ) : <p>{t(`register.sources.${one.source}`, { reference: one.reference ?? "", date: one.sourceDate ? format.dateTime(new Date(one.sourceDate), { dateStyle: "medium", timeZone: "UTC" }) : "" })}</p>}
                      {one.source === "site" && <p className="text-xs text-muted-foreground">{t(one.inStructuredData === null ? "register.dataNotRead" : one.inStructuredData ? "register.dataToo" : "register.dataNot")}</p>}
                    </TableCell>
                    <TableCell role="cell" className={cell}>
                      <div className="flex flex-wrap items-center gap-x-3 gap-y-2 @5xl:flex-nowrap">
                        <Badge variant={one.confirmedAt ? "success" : "neutral"}>{t(one.confirmedAt ? "register.confirmed" : "register.unconfirmed")}</Badge>
                        <FactActions siteId={id} factId={one.id} name={name} confirmed={one.confirmedAt !== null} />
                      </div>
                    </TableCell>
                  </TableRow>
                );
              })}
            </TableBody>
          </Table>
        )}
      </Panel>
      <Panel title={t("register.add")} description={t("register.addHelp")}>
        <AddFact siteId={id} today={new Date().toLocaleDateString("en-CA", { timeZone: site.timeZone })} />
      </Panel>
      <Panel title={t("owner.title")} description={t("owner.help")}>
        <OwnerQuestions text={`${t("owner.intro", { host: site.host })}\n\n${list.join("\n")}`} />
      </Panel>
    </div>
  );
}
