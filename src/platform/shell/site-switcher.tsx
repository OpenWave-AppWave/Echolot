"use client";

import { Check, ChevronsUpDown } from "lucide-react";
import { useTranslations } from "next-intl";
import Link from "next/link";
import { Button } from "@/components/ui/button";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import type { Menu } from "./nav";

/** A long name takes as many lines as it needs. */
const item = "h-auto min-h-8 py-1.5 pointer-coarse:min-h-11";

/** Which site is open, and the way to another one. `compact`: an icon, where a name has no room. */
export function SiteSwitcher({ site, compact = false }: { site: NonNullable<Menu["site"]>; compact?: boolean }) {
  const t = useTranslations();
  const name = t("nav.changeSite", { name: site.name });
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        {compact ? (
          <Button variant="ghost" size="icon" aria-label={name}>
            <ChevronsUpDown aria-hidden="true" strokeWidth={1.5} />
          </Button>
        ) : (
          <Button asChild variant="secondary" className="w-full grid-cols-[minmax(0,1fr)_auto]">
            <button type="button" aria-label={name}>
              <span className="w-full truncate text-left">{site.name}</span>
              <ChevronsUpDown aria-hidden="true" strokeWidth={1.5} />
            </button>
          </Button>
        )}
      </DropdownMenuTrigger>
      <DropdownMenuContent className="w-72 max-w-[calc(100vw-1rem)]">
        {site.all.map(({ id, name }) => (
          <DropdownMenuItem key={id} asChild className={item}>
            <Link href={`/sites/${id}`} aria-current={id === site.id ? "true" : undefined}>
              <span className="min-w-0 flex-1 [overflow-wrap:anywhere]">{name}</span>
              {id === site.id && <Check aria-hidden="true" strokeWidth={1.5} />}
            </Link>
          </DropdownMenuItem>
        ))}
        <DropdownMenuSeparator />
        <DropdownMenuItem asChild className={item}>
          <Link href="/sites">{t("nav.allSites")}</Link>
        </DropdownMenuItem>
        <DropdownMenuItem asChild className={item}>
          <Link href="/sites/new">{t("addSite.title")}</Link>
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
