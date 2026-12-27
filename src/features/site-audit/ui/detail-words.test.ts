import { createFormatter, createTranslator } from "next-intl";
import { expect, it } from "vitest";
import messages from "../../../../messages/en.json";
import { detailsIn } from "./detail-words";

const words = { t: createTranslator({ locale: "en", messages }) as unknown as Parameters<typeof detailsIn>[1]["t"], format: createFormatter({ locale: "en" }), language: null };

it("counts the titles compared out of all of them, and keeps the list of bots under its own label", () => {
  expect(detailsIn({ code: "index_title", details: { compared: 3, of: 104 } }, words)).toMatchObject([{ label: "Titles compared", value: "3 of 104" }]);
  expect(detailsIn({ code: "noindex", details: { of: ["robots", "googlebot"] } }, words)).toMatchObject([{ label: "Whom the ban is for", value: "all bots, googlebot" }]);
});
