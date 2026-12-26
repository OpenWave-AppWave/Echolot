import { expect, it } from "vitest";
import { nextStep } from "./path";

it("the firm is step 2, its data 3, the questions 4, and audit zero has no number", () => {
  const site = { confirmedAt: new Date(), questionsApproved: false, dataSettled: false };
  expect(nextStep({ ...site, confirmedAt: null })).toEqual({ key: "site", number: 2, of: 4 });
  expect(nextStep(site)).toEqual({ key: "data", number: 3, of: 4 });
  expect(nextStep({ ...site, dataSettled: true })).toEqual({ key: "questions", number: 4, of: 4 });
  expect(nextStep({ ...site, questionsApproved: true })).toEqual({ key: "audit" });
});
