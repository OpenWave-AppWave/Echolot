"use client";

import { useTranslations } from "next-intl";
import { type ReactNode, useState, useTransition } from "react";
import { Field } from "@/components/field";
import { FormMessage } from "@/components/form-message";
import { Textarea } from "@/components/textarea";
import { useToast } from "@/components/toast";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Combobox, type ComboboxOption } from "@/components/ui/combobox";
import { Label } from "@/components/ui/label";
import { Select, type SelectOption } from "@/components/ui/select";
import { focusContent, settle } from "@/lib/settle";
import { confirmProfileAction } from "../actions/sites";

export type ProfileValues = { brand: string; brandVariants: string; businessType: string; country: string; language: string; city: string; cityCode: string; services: string; pages: string; platform: string; voice: string; gender: string; firms: string[] };
type Options = Record<"countries" | "languages", ComboboxOption[]> & Record<"businessTypes" | "platforms" | "voices" | "genders", SelectOption[]>;
export type FirmChoice = { key: string; name: string; reason: string };
type Props = { siteId: string; confirmed: boolean; values: ProfileValues; options: Options; firms: FirmChoice[]; firmsNote: string; };

const MOST_FIRMS = 5;
const lines = (text: string) => text.split("\n").map((line) => line.trim()).filter(Boolean);
/** An Input carries its hit area as a transparent border, so its box starts 4 px lower (6 on touch) than a Select or a Textarea. */
const FIELD_MARGIN = "my-1 pointer-coarse:my-1.5";
/** The field an error belongs to. */
const FIELD: Record<string, keyof ProfileValues> = { city_unknown: "city", city_several: "city", city_unchecked: "city", pages_elsewhere: "pages", pages_too_many: "pages" };

/**
 * The form once there is something to fill it with. It stays when the recognition goes on, and what comes later fills it only
 * while nobody has typed.
 */
export function ProfileEditor({ ready, version, ...props }: Props & { ready: boolean; version: string }) {
  const [shown, setShown] = useState(ready ? { version, props } : null);
  const [touched, setTouched] = useState(false);
  if (ready && !touched && shown?.version !== version) setShown({ version, props });
  if (!shown) return null;
  return (
    <div onChange={() => setTouched(true)} onClick={(event) => (event.target as HTMLElement).closest('[role="option"]') && setTouched(true)}>
      <ProfileForm key={shown.version} {...(touched ? shown.props : props)} onSaved={() => setTouched(false)} />
    </div>
  );
}

function ProfileForm({ siteId, confirmed, values: initial, options, firms, firmsNote, onSaved }: Props & { onSaved: () => void }) {
  const t = useTranslations();
  const toast = useToast();
  const [values, setValues] = useState(initial);
  const [cities, setCities] = useState<SelectOption[]>([]);
  const [error, setError] = useState<{ code: string; field?: keyof ProfileValues }>();
  const [pending, startTransition] = useTransition();
  const set = <K extends keyof ProfileValues>(key: K, value: ProfileValues[K]) => setValues((now) => ({ ...now, [key]: value }));
  const required = (["brand", "country", "language"] as const).filter((key) => !values[key].trim());
  const [asked, setAsked] = useState(false);
  const fail = (code: string, field?: keyof ProfileValues) => {
    setError({ code, field });
    if (field) document.getElementById(field)?.focus();
  };
  const errorOf = (key: keyof ProfileValues) => (asked && (required as string[]).includes(key) ? t(`profile.required.${key as "brand"}`) : error?.field === key ? t(`errors.${error.code}`) : undefined);

  const submit = async () => {
    setAsked(true);
    setError(undefined);
    if (required.length) return document.getElementById(required[0])?.focus();
    const { brandVariants, services, pages, cityCode, ...rest } = values;
    const result = await settle(confirmProfileAction)(siteId, {
      ...rest, brandVariants: lines(brandVariants), services: lines(services), pages: lines(pages), cityCode: Number(cityCode) || null,
      businessType: rest.businessType || null, platform: rest.platform || null, voice: rest.voice || null, gender: rest.gender || null,
    });
    if (!result.ok) {
      if ("cities" in result && result.cities) setCities(result.cities.map(({ code, name, region }) => ({ value: String(code), label: `${name}, ${region}` })));
      return fail(result.error, FIELD[result.error]);
    }
    onSaved();
    toast({ title: t(result.otherMarket ? "profile.savedOtherMarket" : "profile.saved") });
    // Before the first save this form gives way to the next step.
    if (!confirmed) focusContent();
  };

  const input = (key: "brand" | "city", more = {}) => <Field id={key} label={t(`profile.${key}`)} value={values[key]} error={errorOf(key)} maxLength={200} onChange={(event) => { set(key, event.target.value); if (key === "city") { set("cityCode", ""); setCities([]); } }} {...more} />;
  const area = (key: "brandVariants" | "services" | "pages") => <Textarea id={key} className={FIELD_MARGIN} label={t(`profile.${key}`)} help={t(`profile.${key}Help`)} rows={4} value={values[key]} error={errorOf(key)} onChange={(event) => set(key, event.target.value)} />;
  const pick = (key: "businessType" | "platform" | "voice" | "gender", list: SelectOption[]) => (
    <Labelled id={key} label={t(`profile.${key}`)}>
      <Select id={key} value={values[key] || "none"} options={[{ value: "none", label: t("profile.unknown") }, ...list]} onValueChange={(value) => set(key, value === "none" ? "" : value)} />
    </Labelled>
  );
  const search = (key: "country" | "language", list: ComboboxOption[]) => (
    <Labelled id={key} label={t(`profile.${key}`)} error={errorOf(key)}>
      <Combobox id={key} value={values[key]} options={list} invalid={Boolean(errorOf(key))} aria-describedby={errorOf(key) && `${key}-error`} onValueChange={(value) => set(key, value)} />
    </Labelled>
  );
  return (
    <form
      method="post"
      noValidate
      className="grid gap-10"
      onSubmit={(event) => {
        event.preventDefault();
        startTransition(submit);
      }}
    >
      <Group title={t("profile.who")}>
        {input("brand", { required: true })}
        {pick("businessType", options.businessTypes)}
        {area("brandVariants")}
        {area("services")}
      </Group>
      <Group title={t("profile.market")}>
        {search("country", options.countries)}
        {search("language", options.languages)}
        {input("city", { help: t("profile.cityHelp") })}
        {cities.length > 0 && (
          <Labelled id="cityCode" label={t("profile.whichCity")}>
            <Select id="cityCode" value={values.cityCode} options={cities} onValueChange={(value) => set("cityCode", value)} />
          </Labelled>
        )}
      </Group>
      <Group title={t("profile.website")}>
        {area("pages")}
        {pick("platform", options.platforms)}
        {pick("voice", options.voices)}
        {values.voice === "i" && pick("gender", options.genders)}
      </Group>
      <fieldset className="grid gap-3">
        <legend className="mb-3 text-base font-medium">{t("profile.firms")}</legend>
        <p className="max-w-2xl text-sm text-text-secondary">{firmsNote}</p>
        {firms.map(({ key, name, reason }) => (
          <label key={key} className="flex min-h-11 items-start gap-3 text-sm">
            <Checkbox className="mt-0.5" checked={values.firms.includes(key)} disabled={!values.firms.includes(key) && values.firms.length >= MOST_FIRMS} onChange={(event) => set("firms", event.target.checked ? [...values.firms, key] : values.firms.filter((one) => one !== key))} />
            <span className="grid min-w-0 gap-0.5 [overflow-wrap:anywhere]">
              <span className="font-medium">{name}</span>
              <span className="text-text-secondary">{reason}</span>
            </span>
          </label>
        ))}
      </fieldset>
      <div className="grid justify-items-start gap-3">
        <FormMessage error={error && !error.field ? t(`errors.${error.code}`) : null} />
        <Button type="submit" pending={pending}>
          {t(confirmed ? "common.save" : "profile.confirm")}
        </Button>
      </div>
    </form>
  );
}

const Group = ({ title, children }: { title: string; children: ReactNode }) => (
  <fieldset className="@container/group min-w-0">
    <legend className="mb-3 text-base font-medium">{title}</legend>
    <div className="grid items-start gap-x-8 gap-y-5 @xl/group:grid-cols-2">{children}</div>
  </fieldset>
);
/** The label and error of a control that has none of its own. */
export const Labelled = ({ id, label, error, children }: { id: string; label: string; error?: string; children: ReactNode }) => (
  <div className="grid gap-1.5">
    <Label htmlFor={id}>{label}</Label>
    <div className={FIELD_MARGIN}>{children}</div>
    {error && (
      <p id={`${id}-error`} className="text-xs text-destructive">
        {error}
      </p>
    )}
  </div>
);
