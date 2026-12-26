import { NextIntlClientProvider } from "next-intl";
import { type ComponentProps, createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { expect, it } from "vitest";
import en from "../../../../../messages/en.json";
import { OpenSite } from "@/platform/shell/open-site";
import SiteError from "./error";

it("a page of a site that failed says in its heading which site it is", () => {
  const view = createElement(OpenSite, { value: "example.com/pl" }, createElement(SiteError, { error: new Error("secret value"), reset: () => {} }));
  const html = renderToStaticMarkup(createElement(NextIntlClientProvider, { locale: "en", messages: en } as unknown as ComponentProps<typeof NextIntlClientProvider>, view));
  expect(html.match(/<h1.*?<\/h1>/g)?.map((one) => one.replace(/<[^>]+>/g, ""))).toEqual(["example.com/pl"]);
  expect(html).toContain(en.error.title);
  expect(html).not.toContain("secret value");
});
