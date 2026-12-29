import { ANSWER_STEPS, citedPlaces, readingSteps, typeHosts, wrongStatements } from "@/features/answers/server";
import { listingSteps } from "@/features/listing/server";
import { articleSteps } from "@/features/articles/server";
import { checkPlaces, collectPlaces } from "@/features/links/server";
import { addTopics, asideOf, buyingPhrases, keepPhrases, QUESTION_STEPS, readPhrases, sortQuestions } from "@/features/questions/server";
import { BING_STEPS, SUBMISSION_STEPS } from "@/features/bing/server";
import { GOOGLE_STEPS } from "@/features/google/server";
import { rivalChanges } from "@/features/competitors/server";
import { adsIn, auditSteps, contentSteps, factsOf, judgeOutside, linkRows, listingNow, LOOK, outsideSteps } from "@/features/site-audit/server";
import { keywordSteps, POSITION_STEPS } from "@/features/search/server";
import { scoreStep } from "@/features/score-report/server";
import { knownIn, lastRegister, openDisagreements, RECOGNITION_STEPS, REREAD } from "@/features/sites/server";
import { ARTICLES } from "./articles";
import type { StepRegistry } from "@/platform/runs/steps";
import { siteAddress } from "@/lib/site-address";
import { testRunsAllowed } from "@/platform/start";
import { TEST_STEPS } from "./test-run";

/** An answer is compared with the website as it is now, which the feature of the sites reads. */
const reading = (after?: string[]) => readingSteps({ reread: REREAD, knownIn }, after);

const ASKING = ANSWER_STEPS.map(({ key }) => key);
export const SCORING = { registerOf: lastRegister };

/** A page of a competitor and one of ours are read by the same code, whenever they were stored. */
const saidOn = (html: string, address: string) => factsOf({ answer: { asked: address, address, hops: [], status: 200, headers: {}, at: new Date(), text: html } }, siteAddress(address)?.host ?? "").page;

/** A trial, point zero and a cycle measure the same: what differs is how often a question is asked and what follows from the result. */
const MEASURING = [...ANSWER_STEPS, ...reading(ASKING), sortQuestions([...ASKING, "read_answers"]), ...auditSteps([REREAD.key]), ...outsideSteps({ buyingPhrases, typeHosts }, ASKING), judgeOutside, ...contentSteps([...ASKING, "read_answers", "sort_questions"], { wrongStatements, openDisagreements }), rivalChanges(["read_firms", "read_listing", "judge_content"], { saidOn, adsIn, listingNow, ...SCORING }), collectPlaces([...ASKING, "read_answers", "judge_outside", "rival_changes"], { citedIn: citedPlaces, linksOf: linkRows }), scoreStep(["judge_access", "judge_outside", "judge_content", "rival_changes"], SCORING)];

const LISTING_STEPS = listingSteps({ listingNow, addTopics });

/** Which steps each kind of run is made of. A feature exports its steps from server.ts and gets its line here. */
export const RUNS: StepRegistry = { recognition: RECOGNITION_STEPS, questions: QUESTION_STEPS, trial: MEASURING, point_zero: MEASURING, cycle: MEASURING, analysis: [...reading(), scoreStep(reading().map(({ key }) => key), SCORING)], drift: [LOOK], google: GOOGLE_STEPS, bing: [...BING_STEPS, scoreStep(BING_STEPS.map(({ key }) => key), SCORING)], positions: POSITION_STEPS, listing: [...LISTING_STEPS, scoreStep(LISTING_STEPS.map(({ key }) => key), SCORING)], keywords: [...keywordSteps({ readPhrases, keepPhrases, addTopics, asideOf }), sortQuestions(["group_phrases"])], links: [checkPlaces, scoreStep([checkPlaces.key], SCORING)], article: articleSteps(ARTICLES), submission: SUBMISSION_STEPS, ...(testRunsAllowed() && { test: TEST_STEPS }) };
