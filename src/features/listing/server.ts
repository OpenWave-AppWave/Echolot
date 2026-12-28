import type { StepDefinition } from "@/platform/runs/steps";
import { type ListingOf, readProfiles } from "./profile";
import { draftReplies } from "./replies";
import { readReviewsStep } from "./reviews";
import { type AddTopics, readReviewTopics } from "./topics";

// What the worker may use: no React and no Next.js in here.
export { planListings } from "./plan";
/** The weekly reading of the listing. The audit says which listing is the firm's, and the bank of questions takes what reviews ask. */
export const listingSteps = ({ listingNow, addTopics }: { listingNow: ListingOf; addTopics: AddTopics }): StepDefinition[] => [readProfiles(listingNow), readReviewsStep(listingNow), readReviewTopics(addTopics), draftReplies];
