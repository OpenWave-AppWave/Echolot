import { describe, expect, it } from "vitest";
import type { AnswerNow } from "@/features/answers/server";
import type { Demand } from "@/platform/db/question-kinds";
import { answeredBySubject, askedOf, inOrder, type MapRow, onMap } from "./question-map";

const OWN = [{ host: "example.com", basePath: "" }];
const answer = (standing: AnswerNow["outcome"]["standing"], { list = [], hosts = [], cited = false, basis = "searched" }: { list?: string[]; hosts?: string[]; cited?: boolean; basis?: "searched" | "memory" } = {}) =>
  ({ basket: "buying", basis, outcome: { standing, cited, list }, sources: hosts.map((host) => ({ host, url: `https://${host}/`, cited: true })) }) as unknown as AnswerNow;
const row = (more: Partial<MapRow>): MapRow => ({ id: "a", question: "Ile to kosztuje?", subject: "price", demand: null, state: null, asked: null, ...more });
const demand = (median: number) => ({ median }) as Demand;

describe("[T.3] the map of questions", () => {
  it("[O.4] counts who is named, who is not recommended and who is cited instead, each from the answers that can tell", () => {
    const answers = [answer("ours", { list: ["Example"], hosts: ["example.com", "rywal.example"] }), answer("absent", { hosts: ["rywal.example", "rywal.example", "katalog.example"] }), answer("absent", { list: ["Rywal"], cited: true }), answer("uncertain"), answer("unread"), answer("refused", { hosts: ["rywal.example"] }), answer("ours", { basis: "memory" })];
    const asked = askedOf("buying", answers, OWN);
    expect(asked.answers).toHaveLength(5);
    expect(asked.ours).toEqual({ hits: 2, of: 3 });
    expect(asked.vacant).toEqual({ hits: 2, of: 4 });
    expect(asked.instead).toEqual([{ host: "rywal.example", answers: 2 }, { host: "katalog.example", answers: 1 }]);
    // Such a question looks for no firm, so that nobody is recommended says nothing.
    expect(askedOf("informational", answers, OWN).vacant).toBeNull();
  });
  it("gives the questions a subject answers of those that were checked, and leaves out a subject nobody checked", () => {
    expect(answeredBySubject([row({ state: "yes" }), row({ state: "partly" }), row({ state: "no" }), row({}), row({ subject: "reviews" })])).toEqual([{ subject: "price", hits: 1, of: 3, open: 1 }]);
  });
  it("[U.3] keeps a question set aside only where the assistants were asked it, and counts it for no subject", () => {
    const rows = [row({ id: "asked", aside: true }), row({ id: "held", aside: true }), row({ id: "kept", state: "yes" })];
    expect(onMap(rows, new Map([["asked", null]])).map(({ id }) => id)).toEqual(["asked", "kept"]);
    expect(answeredBySubject(rows)).toEqual([{ subject: "price", hits: 1, of: 1, open: 0 }]);
  });
  it("puts first what the pages leave open, by demand and then by vacancy; without demand is not zero but last", () => {
    const vacant = (hits: number) => ({ ...askedOf("buying", [], OWN), vacant: { hits, of: 3 } });
    const rows = [row({ id: "yes", state: "yes", demand: demand(900) }), row({ id: "unread" }), row({ id: "no-data", state: "no" }), row({ id: "vacant", state: "no", asked: vacant(3) }), row({ id: "zero", state: "no", demand: demand(0) }), row({ id: "asked", state: "no", demand: demand(100) }), row({ id: "partly", state: "partly", demand: demand(500) })];
    expect(inOrder(rows).map(({ id }) => id)).toEqual(["asked", "zero", "vacant", "no-data", "partly", "unread", "yes"]);
  });
});
