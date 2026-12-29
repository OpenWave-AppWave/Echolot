import { serviceOf, stems } from "@/lib/phrases";
import type { Change } from "@/platform/db/rivals";
import type { Found, Have, Page, Topic } from "./types";

// What follows from a change, by a closed list: one consequence, or none.

/** Words of a question that say nothing of what it is about. */
const LITTLE = new Set("ile jak jaki jaka jakie jakich co czy kto kogo komu gdzie kiedy dlaczego czym czego który która które się jest są być to dla bez nad pod przy oraz lub albo czas how what which who whom where when why is are be do does can should the and for with from was wie welche welcher wer wen wo wann warum ist sind kann und für mit der die das".split(" ").flatMap(stems));
const contentOf = (text: string) => [...new Set(stems(text).filter((one) => one.length > 2 && !LITTLE.has(one)))];
/** One word alone, such as "serwis", is about everything. */
const FEWEST = 2;

/** How many words of a question, or of one of its phrases, stand together in the title or in the first heading. 0: the page is about something else. */
function wordsShared({ title, headings }: Pick<Page, "title" | "headings">, { question, phrases }: Topic): number {
  const said = [title, headings[0]].map((text) => new Set(stems(text ?? "")));
  return Math.max(...[question, ...phrases].map(contentOf).map((words) => (words.length >= FEWEST && said.some((has) => words.every((one) => has.has(one))) ? words.length : 0)));
}
/** The question a page is about; of several, the one that says most. */
export function topicOf(page: Pick<Page, "title" | "headings"> | undefined, topics: Topic[]): Topic | null {
  const [best] = page ? topics.map((topic) => ({ topic, words: wordsShared(page, topic) })).sort((a, b) => b.words - a.words) : [];
  return best?.words ? best.topic : null;
}

/** A page of ours; `page` null: it could not be read. */
export type OwnPage = { id: string; page: Page | null };
/** The prices and times of the register. `isBuilt` false: nobody has read the facts of the website yet. */
export type Register = { isBuilt: boolean; facts: { type: "price" | "timeline"; subject: string | null }[] };
/** Whether we say a price and a term about each question. "No" needs every page about it to be read and the register to be silent; any sign makes it "yes". */
export function haveOf(topics: Topic[], pages: OwnPage[], { isBuilt, facts }: Register): Have {
  const read = pages.every(({ page }) => page);
  return Object.fromEntries(topics.map((topic) => {
    const named = topic.pageId ? [pages.find(({ id }) => id === topic.pageId) ?? { id: topic.pageId, page: null }] : pages.filter(({ page }) => page && wordsShared(page, topic) > 0);
    const says = (type: "price" | "timeline", key: "amounts" | "terms") => {
      const isInRegister = facts.some((one) => one.type === type && (!topic.service || !one.subject || serviceOf(one.subject, [topic.service]) !== null || serviceOf(topic.service, [one.subject]) !== null));
      if (isInRegister || named.some(({ page }) => page?.[key].length)) return true;
      // A page that could not be read may be the one that says it.
      return isBuilt && named.length && (topic.pageId ? named[0].page : read) ? false : null;
    };
    return [topic.id, { price: says("price", "amounts"), term: says("timeline", "terms") }];
  }));
}

/** The change as it is stored, with where it goes. */
export function consequenceOf({ page, ...change }: Found, topics: Topic[], have: Have): Change {
  const isAppeared = change.before === null && change.after !== null;
  if (change.kind === "new_page" || ((change.kind === "price" || change.kind === "term") && isAppeared)) {
    const topic = topicOf(page, topics);
    if (topic && change.kind === "new_page" && topic.state === "no") return { ...change, consequence: "topic", topicId: topic.id };
    if (topic && change.kind !== "new_page" && have[topic.id]?.[change.kind as "price" | "term"] === false) return { ...change, consequence: "our_page", topicId: topic.id };
  }
  return { ...change, consequence: "inform" };
}
