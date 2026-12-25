import type { getTranslations } from "next-intl/server";
import { CopyField } from "@/components/copy-field";
import type { GoogleCandidate, GoogleKind } from "@/platform/db/schema";
import type { stateOf } from "../access";

// What a member's card and the page of a connect link both show.

type T = Awaited<ReturnType<typeof getTranslations<never>>>;
const PANELS = { ga4: "https://analytics.google.com/analytics/web/", gsc: "https://search.google.com/search-console/users" };

/** Where the address of the service account is added, one step for each source. */
export function AddressSteps({ kinds, account, t }: { kinds: GoogleKind[]; account: string; t: T }) {
  return (
    <ol className="grid list-decimal gap-4 pl-5 text-sm marker:text-muted-foreground">
      {[...kinds].sort((a) => (a === "ga4" ? -1 : 1)).map((kind) => (
        <li key={kind}>
          <div className="grid gap-2">
            <p>
              {t.rich(`google.steps.${kind}`, {
                link: (chunks) => (
                  <a href={PANELS[kind]} target="_blank" rel="noreferrer" className="underline underline-offset-4">
                    {chunks}
                  </a>
                ),
              })}
            </p>
            <CopyField value={account} label={t("google.addressFor", { source: t(`runs.sources.${kind}`) })} />
          </div>
        </li>
      ))}
    </ol>
  );
}

/** A source as the form offers it. What is the site's is preselected as a proposal; a person still presses Connect. */
export const choosableOf = (kind: GoogleKind, seen: GoogleCandidate[], t: T) => ({
  kind,
  name: t(`runs.sources.${kind}`),
  options: seen.map(({ property, name, matches }) => ({ value: property, label: kind === "ga4" ? `${name} (${property.replace("properties/", "")})` : property, hint: matches ? undefined : t("google.otherAddress") })),
  proposed: seen.find(({ matches }) => matches)?.property ?? "",
});

/** Signed in, looked, and nothing of the site is there. */
export const seesNothing = ({ kind, row, email }: Awaited<ReturnType<typeof stateOf>>[number]) =>
  !!email && !!row?.facts.grant && !!row.facts.checkedAt && !row.facts.code && !row.facts.seen?.some(({ matches }) => matches) && (kind === "ga4" || !row.facts.seen?.length);
