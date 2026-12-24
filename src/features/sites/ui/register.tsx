import { Badge } from "@/components/ui/badge";
import { EmptyState } from "@/components/empty-state";
import { LinkChip } from "@/components/link-chip";
import { Panel } from "@/components/panel";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { withoutQueryValues } from "@/platform/db/client";
import { registerOf } from "../recognition/facts";
import { AddFact, FactActions, OwnerQuestions } from "./register-forms";
import { sitePage } from "./site-parts";

type Side = { value: string; address: string | null };

/** What the app knows about the firm: each fact with its source, what does not agree, and what to ask the owner. */
export async function Register({ id }: { id: string }) {
  const { site, words: { t, format } } = await sitePage(id);
  const { facts, findings, questions, read, all } = await withoutQueryValues(registerOf(id));
  const at = (address: string) => new URL(address, site.displayUrl).href;
  const list = questions.map(({ key, state, values }, i) => `${i + 1}. ${t(`owner.questions.${key}`)}${state === "answered" ? `\n   ${t("owner.siteSays", { values: values.join("; ") })}` : state === "not_found" ? `\n   ${t("owner.notFound", { count: all })}` : state === "not_checked" ? `\n   ${t("owner.notChecked", { read, all })}` : ""}`);
  return (
    <div className="grid w-full max-w-work min-w-0 gap-10">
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
                    {sides.map(({ value, address }, i) => (
                      <li key={i}>
                        {value} {address ? <LinkChip href={at(address)} newTab={t("register.newTab")}>{at(address)}</LinkChip> : t("register.inData")}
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
          <Table aria-label={t("register.title", { count: facts.length })}>
            <TableHeader>
              <TableRow>
                <TableHead>{t("register.fact")}</TableHead>
                <TableHead>{t("register.source")}</TableHead>
                <TableHead>{t("register.state")}</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {facts.map((one) => {
                const name = [one.subject, one.value].filter(Boolean).join(": ");
                return (
                  <TableRow key={one.id}>
                    <TableCell className="align-top whitespace-normal [overflow-wrap:anywhere]">
                      <span className="text-xs text-muted-foreground">{t(`register.types.${one.type}`)}</span>
                      <p className="font-medium">{name}</p>
                      {one.quote && one.quote !== one.value && <p className="text-text-secondary">„{one.quote}”</p>}
                    </TableCell>
                    <TableCell className="align-top whitespace-normal [overflow-wrap:anywhere]">
                      {one.address ? <LinkChip href={at(one.address)} newTab={t("register.newTab")}>{at(one.address)}</LinkChip> : <p>{t(`register.sources.${one.source}`, { reference: one.reference ?? "", date: one.sourceDate ? format.dateTime(new Date(one.sourceDate), { dateStyle: "medium", timeZone: "UTC" }) : "" })}</p>}
                      {one.source === "site" && <p className="text-xs text-muted-foreground">{t(one.inStructuredData === null ? "register.dataNotRead" : one.inStructuredData ? "register.dataToo" : "register.dataNot")}</p>}
                    </TableCell>
                    <TableCell className="align-top whitespace-normal">
                      <div className="grid justify-items-start gap-1.5">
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
