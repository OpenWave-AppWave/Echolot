import type { Metadata, Viewport } from "next";
import { NextIntlClientProvider } from "next-intl";
import { getLocale, getMessages, getTranslations } from "next-intl/server";
import { headers } from "next/headers";
import { ThemeProvider } from "next-themes";
import { IBM_Plex_Mono, IBM_Plex_Sans } from "next/font/google";
import type { ReactNode } from "react";
import { InputModality } from "@/components/input-modality";
import { TooltipProvider } from "@/components/ui/tooltip";
import { clientMessages } from "@/i18n/client-messages";
import "./globals.css";
import "./print.css";

// IBM Plex Sans for words and figures, IBM Plex Mono only for codes; two weights, latin-ext for Polish.
const plexSans = IBM_Plex_Sans({ subsets: ["latin", "latin-ext"], weight: ["400", "500"], variable: "--font-plex-sans" });
const plexMono = IBM_Plex_Mono({ subsets: ["latin", "latin-ext"], weight: ["400", "500"], variable: "--font-plex-mono" });

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations("meta");
  return { title: { default: "Echolot", template: "%s, Echolot" }, description: t("description") };
}

export const viewport: Viewport = {
  themeColor: [
    { media: "(prefers-color-scheme: light)", color: "#fbfaf8" },
    { media: "(prefers-color-scheme: dark)", color: "#191714" },
  ],
};

export default async function RootLayout({ children }: { children: ReactNode }) {
  const [locale, messages, nonce] = await Promise.all([getLocale(), getMessages(), headers().then((h) => h.get("x-nonce") ?? undefined)]);
  return (
    <html lang={locale} className={`${plexSans.variable} ${plexMono.variable} h-full antialiased`} suppressHydrationWarning>
      <body className="min-h-full font-sans">
        <InputModality />
        <NextIntlClientProvider messages={clientMessages(messages)}>
          {/* The theme script runs before hydration: it needs the page's CSP nonce (src/proxy.ts). */}
          <ThemeProvider attribute="class" defaultTheme="system" enableSystem disableTransitionOnChange nonce={nonce}>
            <TooltipProvider>{children}</TooltipProvider>
          </ThemeProvider>
        </NextIntlClientProvider>
      </body>
    </html>
  );
}
