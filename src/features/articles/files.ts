import { dayIn } from "@/lib/days";
import { escaped, htmlOf, markdownOf as written, plainMarkdown } from "@/lib/markdown";
import type { Text } from "./check";

// An approved text as a person takes it to the website. The app publishes nothing.

export type Handed = Text & { author: string; approvedAt: Date; brand: string; language: string; home: string; zone: string };

/** What the page says to machines: the same words as the text. */
export const dataOf = ({ title, description, author, approvedAt, brand, language, home, zone }: Handed) => ({
  "@context": "https://schema.org", "@type": "BlogPosting", headline: title, description, inLanguage: language,
  author: { "@type": "Person", name: author }, publisher: { "@type": "Organization", name: brand, url: home },
  dateModified: dayIn(approvedAt, zone),
});
/** Nothing in the text may end the script it stands in. */
export const scriptOf = (one: Handed) => `<script type="application/ld+json">\n${JSON.stringify(dataOf(one), null, 2).replace(/</g, "\\u003c")}\n</script>`;
export const markdownOf = ({ title, body }: Text) => `# ${plainMarkdown(title)}\n\n${written(body)}\n`;
export const pageHtmlOf = (one: Handed) => `<article>\n<h1>${escaped(one.title)}</h1>\n${htmlOf(one.body)}\n</article>\n${scriptOf(one)}\n`;
/** JSON strings are YAML strings too. */
export const fileOf = (one: Handed) => `---\n${Object.entries({ title: one.title, description: one.description, author: one.author, date: dayIn(one.approvedAt, one.zone), lang: one.language }).map(([key, value]) => `${key}: ${JSON.stringify(value)}`).join("\n")}\n---\n\n${markdownOf(one)}`;
/** A name of a file and of an address. */
export const slugOf = (title: string) => title.toLowerCase().replaceAll("ł", "l").normalize("NFD").replace(/\p{M}/gu, "").replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 80) || "article";
