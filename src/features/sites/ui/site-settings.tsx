import { Facts } from "@/components/facts";
import { Panel } from "@/components/panel";
import { buttonVariants } from "@/components/ui/button";
import { RemoveSite } from "./remove-site";
import { sitePage } from "./site-parts";

export async function SiteSettings({ id }: { id: string }) {
  const { site, words, user } = await sitePage(id);
  const { t, format } = words;
  const name = (value: string | null, type: "region" | "language") => value && (format.displayName(value, { type }) ?? value);
  const facts = [
    { key: "address", value: site.displayUrl },
    { key: "brand", value: [site.brand, ...site.brandVariants].filter(Boolean).join(", ") },
    { key: "businessType", value: site.businessType && t(`site.businessTypes.${site.businessType}`) },
    { key: "city", value: site.city },
    { key: "country", value: name(site.country, "region") },
    { key: "language", value: name(site.language, "language") },
    { key: "services", value: site.services.join(", ") },
    { key: "timeZone", value: site.timeZone },
  ];
  return (
    <div className="grid w-full max-w-work min-w-0 gap-6">
      <Panel title={t("site.facts.title")}>
        <Facts items={facts.flatMap(({ key, value }) => (value ? [{ key, label: t(`site.facts.${key}`), value }] : []))} />
      </Panel>
      <Panel title={t("site.export.title")} description={t("site.export.help")}>
        <a href={`/api/sites/${site.id}/export`} download className={buttonVariants({ variant: "secondary" })}>
          {t("site.export.button")}
        </a>
      </Panel>
      {user.role === "admin" && (
        <Panel title={t("site.remove.title")} description={t("site.remove.help")}>
          <RemoveSite id={site.id} address={site.host + site.basePath} />
        </Panel>
      )}
    </div>
  );
}
