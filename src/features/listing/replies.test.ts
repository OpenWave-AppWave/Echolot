import { expect, test } from "vitest";
import { fixedReply, isSafe } from "./replies";

const review = { text: "Pani Anna naprawiła mój ekspres w dwa dni, choć leżałam chora na grypę." };
const safe = (reply: string, privateFacts: string[] = []) => isSafe(reply, review, privateFacts);

test("[V.3] a draft that repeats a private fact, offers something or speaks of treatment is not shown", () => {
  expect(safe("Dziękujemy za miłe słowa. Cieszymy się, że mogliśmy pomóc.")).toBe(true);
  expect(safe("Dziękujemy, dużo siły po tej grypie.", ["grypie"])).toBe(false);
  // The quote and the reply say it in two grammatical forms.
  expect(safe("Przykro nam z powodu chorego serca.", ["chore serce"])).toBe(false);
  for (const reply of [
    "Dziękujemy. Następnym razem damy rabat.", "Oddamy 50 zł.", "Prosimy o telefon: 123 456 789.", "Zapraszamy na www.example.com.", "Prosimy pisać na biuro@example.com.",
    "Zapraszamy na ul. Długą 5.", "Dziękujemy za wizytę.", "Cieszymy się, że leczenie pomogło.", "Thank you for being our patient.", "We will give you a refund.",
    "Miło, że naprawiła mój ekspres w dwa dni nasza ekipa.", "", "Dziękujemy. ".repeat(80),
    "Dziękujemy, więcej na bit.ly/abc", "Dziękujemy. Zobacz firma.shop.", "Thank you. See evil\u200b.com", "Thank you. 10% off your next order!", "Thank you. Get money off your next order.", "Dziękujemy. Będzie taniej, dorzucimy upust i bonus.", "Dziękujemy. Oddamy pieniądze.",
    "Dziękujemy. Zwracamy sto złotych.", "Dziękujemy, prosimy dzwonić: 600 - 100 - 200.", "Dziękujemy, 600/100/200.", "Dziękujemy. Długa 5, Warszawa.", "Спасибо, dziękujemy.", "Vielen Dank für alles.",
  ]) expect(safe(reply), reply).toBe(false);
});

test("[V.3] stars without a word get a text of the site's language, and a review in a third language an English one", () => {
  expect(fixedReply({ rating: 5, text: null, language: null }, "pl")).toMatch(/^Dziękujemy za opinię i za zaufanie/);
  expect(fixedReply({ rating: 1, text: null, language: null }, "en")).toMatch(/sorry/);
  expect(fixedReply({ rating: 3, text: "Ganz gut.", language: "de" }, "pl")).toMatch(/^Thank you/);
});

test("[V.3] no fixed text breaks the rules it stands in for", () => {
  for (const language of ["pl", "en"]) for (const rating of [1, 3, 5]) expect(safe(fixedReply({ rating, text: "x", language }, null))).toBe(true);
});
