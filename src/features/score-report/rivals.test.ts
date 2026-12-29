import { expect, it } from "vitest";
import { rivalReasons, type RivalsKnown } from "./rivals";

const [OCTOBER, NOVEMBER] = ["2026-10-03T06:00:00.000Z", "2026-11-02T06:00:00.000Z"];
type One = RivalsKnown["changes"][number];
const text = (more: Partial<One> = {}): One => ({ kind: "new_page", consequence: "topic", topicId: "t", firmIds: ["a"], to: OCTOBER, ...more });
const price = text({ kind: "price", consequence: "our_page" });
const compared = (to: string, price: boolean | null, reviews: "faster" | "not" | "unknown" = "unknown") => ({ to, reviews, reviewsOf: 3, have: { t: { price, term: null } } });
const told = (more: Partial<RivalsKnown>, state: "yes" | "partly" | "no" | null = "no") => rivalReasons({ changes: [], comparisons: [], firmIds: ["a", "b"], ...more }, new Map([["t", { question: "Ile to trwa?", state }]]));
const codes = (...of: Parameters<typeof told>) => told(...of).map(({ code }) => code);

it("[J.5] each reason stands until what it says is known not to be true", () => {
  expect((["no", "partly", null, "yes"] as const).map((state) => codes({ changes: [text()] }, state).length)).toEqual([1, 1, 1, 0]);
  // The newest comparison that knows decides: one that could not tell takes nothing away.
  const of = (...comparisons: ReturnType<typeof compared>[]) => codes({ changes: [price], comparisons }, "yes");
  expect(of(compared(OCTOBER, false))).toEqual(["rival_price"]);
  expect(of(compared(NOVEMBER, null), compared(OCTOBER, false))).toEqual(["rival_price"]);
  expect(of(compared(NOVEMBER, true), compared(OCTOBER, false))).toEqual([]);
  const reviews = (...said: ("faster" | "not" | "unknown")[]) => told({ comparisons: said.map((one, i) => compared(i ? OCTOBER : NOVEMBER, null, one)) });
  expect(reviews("faster")).toMatchObject([{ code: "rivals_reviews_faster", firms: 3, topicId: null }]);
  expect(reviews("unknown", "faster")).toHaveLength(1);
  expect(reviews("not", "faster")).toEqual([]);
});
it("[J.5] a second firm joins the reason that is there, and one that left the list is no competitor any more", () => {
  expect(told({ changes: [text(), text({ firmIds: ["b"], to: NOVEMBER })] })).toEqual([{ code: "rival_text", topicId: "t", question: "Ile to trwa?", firmIds: ["a", "b"], firms: 2, at: new Date(NOVEMBER) }]);
  expect(told({ changes: [text()], firmIds: ["b"] })).toEqual([]);
  // What leads nowhere, and a question that is not in the working list, give no reason.
  expect(told({ changes: [text({ consequence: "inform", topicId: undefined }), text({ topicId: "aside" })] })).toEqual([]);
});
