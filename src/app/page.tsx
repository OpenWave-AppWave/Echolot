import { getTranslations } from "next-intl/server";
import { LocaleSwitcher } from "@/components/locale-switcher";
import { ThemeToggle } from "@/components/theme-toggle";
import { Wordmark } from "@/components/wave-mark";

export default async function HomePage() {
  const t = await getTranslations("home");
  return (
    <>
      <header className="flex h-16 items-center justify-between gap-4 px-4 sm:px-8">
        <Wordmark name="echolot" glyph="echolot" />
        <div className="flex items-center gap-2">
          <LocaleSwitcher quiet />
          <ThemeToggle />
        </div>
      </header>
      <main id="main" className="grid max-w-xl gap-1 px-4 py-12 sm:px-8">
        <h1 className="text-2xl font-medium text-balance">{t("title")}</h1>
        <p className="text-sm text-pretty text-text-secondary">{t("description")}</p>
      </main>
    </>
  );
}
