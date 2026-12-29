"use client";

import { useTranslations } from "next-intl";
import { useState, useTransition } from "react";
import { Field } from "@/components/field";
import { useToast } from "@/components/toast";
import { Button } from "@/components/ui/button";
import { Select } from "@/components/ui/select";
import { settle } from "@/lib/settle";
import { addFirmAction, removeDomainAction } from "../actions/firms";
import { Labelled } from "./profile-form";

type Listed = { id: string; name: string; host: string | null; alsoHosts: string[] };
const NEW = "new";

/** Adds a competitor by its address, or another website of one that is on the list. */
export function FirmsForm({ siteId, firms, isFull, name: proposed = "" }: { siteId: string; firms: Listed[]; isFull: boolean; /** Known from answers by its name only. */ name?: string }) {
  const t = useTranslations();
  const toast = useToast();
  const [pending, startTransition] = useTransition();
  const [address, setAddress] = useState("");
  const [name, setName] = useState(proposed);
  const [whose, setWhose] = useState(isFull && firms.length ? firms[0].id : NEW);
  const [error, setError] = useState<string>();
  const add = async () => {
    setError(undefined);
    const result = await settle(addFirmAction)(siteId, { address, name, firmId: whose === NEW ? null : whose });
    if (!result.ok) {
      setError(result.error);
      return document.getElementById("firm-address")?.focus();
    }
    setAddress("");
    setName("");
    toast({ title: t(whose === NEW ? "firms.added" : "firms.domainAdded") });
  };
  const remove = (firmId: string, host: string) =>
    startTransition(async () => {
      const result = await settle(removeDomainAction)(siteId, firmId, host);
      toast(result.ok ? { title: t("firms.domainRemoved") } : { variant: "error", title: t(`errors.${result.error}`) });
      document.getElementById("firm-address")?.focus();
    });
  const others = firms.flatMap(({ id, name: of, alsoHosts }) => alsoHosts.map((host) => ({ id, of, host })));
  return (
    <div className="grid gap-6">
      {others.length > 0 && (
        <ul className="grid text-sm" aria-label={t("firms.domains")}>
          {others.map(({ id, of, host }) => (
            <li key={`${id} ${host}`} className="flex flex-wrap items-center justify-between gap-x-4 border-b border-border py-1">
              <span className="[overflow-wrap:anywhere]">{t("firms.also", { name: of, host })}</span>
              <Button size="sm" variant="ghost" disabled={pending} aria-label={t("firms.removeDomain", { host })} onClick={() => remove(id, host)}>{t("firms.remove")}</Button>
            </li>
          ))}
        </ul>
      )}
      <form method="post" noValidate className="grid gap-5" onSubmit={(event) => { event.preventDefault(); startTransition(add); }}>
        <div className="grid items-start gap-x-8 gap-y-5 @xl/main:grid-cols-2">
          <Field id="firm-address" label={t("firms.address")} help={t("firms.addressHelp")} value={address} maxLength={2048} autoComplete="off" inputMode="url" error={error && t(`errors.${error}`)} onChange={(event) => setAddress(event.target.value)} />
          {firms.length > 0 && (
            <Labelled id="firm-whose" label={t("firms.whose")}>
              <Select id="firm-whose" value={whose} options={[...(isFull ? [] : [{ value: NEW, label: t("firms.new") }]), ...firms.map((one) => ({ value: one.id, label: t("firms.other", { name: one.name }) }))]} onValueChange={setWhose} />
            </Labelled>
          )}
          {whose === NEW && <Field id="firm-name" label={t("firms.name")} help={t("firms.nameHelp")} value={name} maxLength={200} autoComplete="off" onChange={(event) => setName(event.target.value)} />}
        </div>
        <Button type="submit" variant="secondary" className="justify-self-start" pending={pending}>{t("firms.add")}</Button>
      </form>
    </div>
  );
}
