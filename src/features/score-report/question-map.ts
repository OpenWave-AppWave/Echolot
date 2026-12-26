import { type AnswerNow, figure, type Report } from "@/features/answers/server";
import { isOwn } from "@/lib/own-address";
import type { Basket, Demand, Subject } from "@/platform/db/question-kinds";
import type { TopicState } from "@/platform/db/schema";

// Both sides of each question of customers: whether the website answers it, and what assistants do with it.

export type Asked = {
  basket: Basket;
  /** Answers with a web search, without those that refused. */
  answers: AnswerNow[];
  /** Of the read ones: those that recommend no firm. Only a buying question looks for a firm. */
  vacant: { hits: number; of: number } | null;
  /** Of those where it is known whose name stands there: those that name the firm or cite its website. */
  ours: { hits: number; of: number };
  /** Other websites, by the answers that cite them. */
  instead: { host: string; answers: number }[];
};
/** `aside`: set aside since, or before: no result of the website is shown for it. */
export type MapTopic = { id: string; question: string; subject: Subject; demand: Demand | null; aside?: boolean };
export type MapRow = MapTopic & {
  /** Null: this question was not held against the pages. */
  state: TopicState | null;
  /** Null: the question is not in the set that was measured. */
  asked: Asked | null;
};

/** A question set aside stays only where the assistants were asked it, so that the count of asked questions stays true. */
export const onMap = <T extends MapTopic>(topics: T[], asked: ReadonlyMap<string, unknown>) => topics.filter(({ id, aside }) => !aside || asked.has(id));

export function askedOf(basket: Basket, answers: AnswerNow[], own: Report["us"]["own"]): Asked {
  const here = answers.filter(({ basis, outcome }) => basis !== "memory" && outcome.standing !== "refused");
  const plain = here.filter(({ outcome }) => outcome.standing !== "unread" && outcome.standing !== "uncertain");
  const hosts = Map.groupBy(here.flatMap(({ sources }) => [...new Set(sources.flatMap(({ cited, url, host }) => (cited && !isOwn(url, own) ? [host] : [])))]), (host) => host);
  return {
    basket,
    answers: here,
    vacant: basket === "buying" ? figure("answers_vacant", answers, "searched") : null,
    ours: { hits: plain.filter(({ outcome }) => outcome.standing === "ours" || outcome.cited).length, of: plain.length },
    instead: [...hosts].map(([host, all]) => ({ host, answers: all.length })).sort((a, b) => b.answers - a.answers || a.host.localeCompare(b.host)),
  };
}

const STATES: (TopicState | null)[] = ["no", "partly", null, "yes"];
/** What the pages leave open first, then by demand and by how often nobody is recommended, as in the queue of tasks. */
export const inOrder = <Row extends MapRow>(rows: Row[]) => {
  const vacancy = ({ asked }: Row) => (asked?.vacant?.of ? asked.vacant.hits / asked.vacant.of : -1);
  return rows.toSorted((a, b) => STATES.indexOf(a.state) - STATES.indexOf(b.state) || (b.demand?.median ?? -1) - (a.demand?.median ?? -1) || vacancy(b) - vacancy(a) || a.question.localeCompare(b.question));
};

/** Per subject: how many questions the website answers, of those that were held against it. One without any is left out. */
export function answeredBySubject(rows: MapRow[]) {
  return [...Map.groupBy(rows.filter(({ aside }) => !aside), ({ subject }) => subject)].flatMap(([subject, all]) => {
    const checked = all.filter(({ state }) => state);
    return checked.length ? [{ subject, hits: checked.filter(({ state }) => state === "yes").length, of: checked.length, open: all.length - checked.length }] : [];
  });
}
