import { isHeld } from "@/platform/db/google-schema";
import { promisify } from "node:util";
import { gunzip } from "node:zlib";
import { and, asc, eq, getTableColumns, gt, inArray, type SQL } from "drizzle-orm";
import type { PgTable } from "drizzle-orm/pg-core";
import { bingSourceOf } from "@/platform/db/bing-pages";
import { db } from "@/platform/db/client";
import { article, place, review, analyticsRow, botHit, logAlive, logDay, logSource, bingCrawl, bingFeed, bingPage, bingRow, bingTitle, copilotImport, copilotRow, changeSubmission, indexNow, sitemapAddress, answer, answerReading, answerRuling, answerSource, answerStatement, connectLink, fact, finding, firm, followedPhrase, guideStep, connectionTest, enquiryCount, googleGrant, googleSource, mentionData, modelCall, page, pageCard, pageInspection, pageReading, panelConfirmation, phrase, positionReading, providerCall, question, questionSet, rawResponse, run, searchRow, runEvent, runEventDaily, runPlan, runPlatform, runResult, runScore, runStep, round, site, siteChange, siteLookalike, siteOutage, siteProbe, siteProposal, siteSource, statementDecision, task, taskDecision, topic, topicAnswer } from "@/platform/db/schema";

const unpack = promisify(gunzip);
const EVENTS_AT_ONCE = 5000;

/** Every stored record of a site, but not when each member opened it, as one JSON document, in pieces, so that a year of events never sits in memory. */
export async function* exportSite(id: string): AsyncGenerator<string> {
  const [found] = await db.select().from(site).where(eq(site.id, id));
  if (!found) return;
  const all = (table: PgTable, where: SQL) => db.select(getTableColumns(table)).from(table).where(where);
  const sets = db.select({ id: questionSet.id }).from(questionSet).where(eq(questionSet.siteId, id));
  const runs = db.select({ id: run.id }).from(run).where(eq(run.siteId, id));
  const steps = db.select({ id: runStep.id }).from(runStep).where(inArray(runStep.runId, runs));
  const given = db.select({ id: answer.id }).from(answer).where(eq(answer.siteId, id));
  const readings = db.select({ id: answerReading.id }).from(answerReading).where(eq(answerReading.siteId, id));
  const parts: [string, PgTable, SQL][] = [
    ["pages", page, eq(page.siteId, id)],
    ["pageReadings", pageReading, eq(pageReading.siteId, id)],
    ["proposals", siteProposal, eq(siteProposal.siteId, id)],
    ["facts", fact, eq(fact.siteId, id)],
    ["firms", firm, eq(firm.siteId, id)],
    ["sources", siteSource, eq(siteSource.siteId, id)],
    ["topics", topic, eq(topic.siteId, id)],
    ["reviews", review, eq(review.siteId, id)],
    ["phrases", phrase, eq(phrase.siteId, id)],
    ["followedPhrases", followedPhrase, eq(followedPhrase.siteId, id)],
    ["positionReadings", positionReading, eq(positionReading.siteId, id)],
    ["questionSets", questionSet, eq(questionSet.siteId, id)],
    ["questions", question, inArray(question.questionSetId, sets)],
    ["plannedRuns", runPlan, eq(runPlan.siteId, id)],
    ["runs", run, eq(run.siteId, id)],
    ["runSteps", runStep, inArray(runStep.runId, runs)],
    ["runResults", runResult, inArray(runResult.runStepId, steps)],
    ["platforms", runPlatform, inArray(runPlatform.runId, runs)],
    ["answers", answer, eq(answer.siteId, id)],
    ["answerSources", answerSource, inArray(answerSource.answerId, given)],
    ["answerReadings", answerReading, eq(answerReading.siteId, id)],
    ["answerStatements", answerStatement, inArray(answerStatement.readingId, readings)],
    ["statementDecisions", statementDecision, inArray(statementDecision.answerId, given)],
    ["answerRulings", answerRuling, inArray(answerRuling.answerId, given)],
    ["lookalikes", siteLookalike, eq(siteLookalike.siteId, id)],
    ["mentionData", mentionData, inArray(mentionData.runId, runs)],
    ["probes", siteProbe, eq(siteProbe.siteId, id)],
    ["pageCards", pageCard, eq(pageCard.siteId, id)],
    ["topicAnswers", topicAnswer, inArray(topicAnswer.runId, runs)],
    ["scores", runScore, eq(runScore.siteId, id)],
    ["tasks", task, eq(task.siteId, id)],
    ["taskDecisions", taskDecision, inArray(taskDecision.taskId, db.select({ id: task.id }).from(task).where(eq(task.siteId, id)))],
    ["linkPlaces", place, eq(place.siteId, id)],
    ["articles", article, eq(article.siteId, id)],
    ["changes", siteChange, eq(siteChange.siteId, id)],
    ["outages", siteOutage, eq(siteOutage.siteId, id)],
    ["rounds", round, eq(round.siteId, id)],
    ["findings", finding, eq(finding.siteId, id)],
    ["calls", providerCall, eq(providerCall.siteId, id)],
    ["modelCalls", modelCall, eq(modelCall.siteId, id)],
    ["eventsPerDay", runEventDaily, eq(runEventDaily.siteId, id)],
    ["pageInspections", pageInspection, eq(pageInspection.siteId, id)],
    ["enquiryCounts", enquiryCount, eq(enquiryCount.siteId, id)],
    ["bingRows", bingRow, eq(bingRow.siteId, id)],
    ["bingCrawl", bingCrawl, eq(bingCrawl.siteId, id)],
    ["bingPages", bingPage, eq(bingPage.siteId, id)],
    ["bingTitles", bingTitle, eq(bingTitle.siteId, id)],
    ["copilotImports", copilotImport, eq(copilotImport.siteId, id)],
    ["bingSitemaps", bingFeed, eq(bingFeed.siteId, id)],
    ["indexNow", indexNow, eq(indexNow.siteId, id)],
    ["sitemapAddresses", sitemapAddress, eq(sitemapAddress.siteId, id)],
    ["submissions", changeSubmission, eq(changeSubmission.siteId, id)],
    ["logDays", logDay, eq(logDay.siteId, id)],
    ["logAlive", logAlive, eq(logAlive.siteId, id)],
    ["panelConfirmations", panelConfirmation, eq(panelConfirmation.siteId, id)],
    ["guideSteps", guideStep, eq(guideStep.siteId, id)],
  ];
  yield `{"exportedAt":${JSON.stringify(new Date())},"site":${JSON.stringify(found)}`;
  // The mark around untrusted text stays unknown to everybody, so that no page can close it.
  for (const [name, table, where] of parts) yield `,"${name}":${JSON.stringify(await all(table, where), (key, value) => (key === "requestMark" ? undefined : value))}`;
  // The sealed token is a secret and leaves the database for nobody.
  const grant = { id: googleGrant.id, siteId: googleGrant.siteId, email: googleGrant.email, createdAt: googleGrant.createdAt };
  // What could be chosen is not the site's data: it is what an access saw.
  const chosen = await db.select().from(googleSource).where(eq(googleSource.siteId, id));
  // Until a reading starts over, what is stored may still be of the property chosen before: that is not the site's.
  const held = (kind: "gsc" | "ga4") => {
    const row = chosen.find((one) => one.kind === kind);
    return !row || isHeld(row);
  };
  const sources = chosen.map(({ facts: { matches, checkedAt, code }, sync, ...row }) => ({ ...row, facts: { matches, checkedAt, code }, sync: isHeld(row) ? sync : {} }));
  yield `,"googleSources":${JSON.stringify(sources)}`;
  yield `,"connectionTests":${JSON.stringify(held("ga4") ? await all(connectionTest, eq(connectionTest.siteId, id)) : [])}`;
  yield `,"googleAccounts":${JSON.stringify(await db.select(grant).from(googleGrant).where(eq(googleGrant.siteId, id)))}`;
  const bing = await bingSourceOf(id);
  yield `,"bingSources":${JSON.stringify(bing ? [bing] : [])}`;
  const link = { id: connectLink.id, siteId: connectLink.siteId, createdBy: connectLink.createdBy, createdAt: connectLink.createdAt, expiresAt: connectLink.expiresAt, usedAt: connectLink.usedAt, revokedAt: connectLink.revokedAt };
  yield `,"connectLinks":${JSON.stringify(await db.select(link).from(connectLink).where(eq(connectLink.siteId, id)))}`;
  const sender = { siteId: logSource.siteId, kind: logSource.kind, heartbeatAt: logSource.heartbeatAt, lineAt: logSource.lineAt, writtenAt: logSource.writtenAt, backlogBytes: logSource.backlogBytes, testStartedAt: logSource.testStartedAt, limitedAt: logSource.limitedAt, clockAheadAt: logSource.clockAheadAt, lostAt: logSource.lostAt };
  yield `,"logSources":${JSON.stringify(await db.select(sender).from(logSource).where(eq(logSource.siteId, id)))}`;
  // Months of search rows are too many to hold at once: one day at a time.
  for (const [name, table, kind] of [["searchRows", searchRow, "gsc"], ["analyticsRows", analyticsRow, "ga4"]] as const) {
    const days = held(kind) ? await db.selectDistinct({ day: table.day }).from(table).where(eq(table.siteId, id)).orderBy(asc(table.day)) : [];
    yield `,"${name}":[`;
    let first = true;
    for (const { day } of days) {
      const rows = await db.select().from(table).where(and(eq(table.siteId, id), eq(table.day, day)));
      yield (first ? "" : ",") + JSON.stringify(rows).slice(1, -1);
      first = false;
    }
    yield "]";
  }
  // Files of queries and pages are kept whole, each of them: one file at a time.
  yield ',"copilotRows":[';
  let none = true;
  for (const { id: importId } of await db.select({ id: copilotImport.id }).from(copilotImport).where(eq(copilotImport.siteId, id)).orderBy(asc(copilotImport.at))) {
    const rows = await db.select().from(copilotRow).where(eq(copilotRow.importId, importId));
    if (!rows.length) continue;
    yield (none ? "" : ",") + JSON.stringify(rows).slice(1, -1);
    none = false;
  }
  yield "]";
  yield ',"botVisits":[';
  for (let last = "", first = true; ; first = false) {
    const hits = await db.select().from(botHit).where(and(eq(botHit.siteId, id), gt(botHit.hash, last))).orderBy(asc(botHit.hash)).limit(EVENTS_AT_ONCE);
    if (hits.length) yield (first ? "" : ",") + JSON.stringify(hits).slice(1, -1);
    if (hits.length < EVENTS_AT_ONCE) break;
    last = hits.at(-1)!.hash;
  }
  yield "]";
  yield ',"events":[';
  for (let last = 0, first = true; ; first = false) {
    const events = await db.select().from(runEvent).where(and(eq(runEvent.siteId, id), gt(runEvent.id, last))).orderBy(asc(runEvent.id)).limit(EVENTS_AT_ONCE);
    if (events.length) yield (first ? "" : ",") + JSON.stringify(events).slice(1, -1);
    if (events.length < EVENTS_AT_ONCE) break;
    last = events.at(-1)!.id;
  }
  yield '],"rawAnswers":[';
  // One at a time: a single one may take many megabytes.
  // Of Google and Bing only the answers of the property that is chosen now (or was until it was disconnected): others are not the site's.
  const current = new Map<string, string | null | undefined>([...sources.map(({ kind, property, dataProperty }) => [kind, property ?? dataProperty] as const), ["bing", bing?.siteUrl]]);
  const kept = await db.select({ id: rawResponse.id, createdAt: rawResponse.createdAt, about: rawResponse.about }).from(rawResponse).where(eq(rawResponse.siteId, id)).orderBy(asc(rawResponse.createdAt));
  const answers = kept.filter(({ about }) => !about || about.source === "indexnow" || about.source === "copilot" || current.get(about.source) === about.property);
  let first = true;
  for (const answer of answers) {
    const [raw] = await db.select({ body: rawResponse.body }).from(rawResponse).where(eq(rawResponse.id, answer.id));
    if (!raw) continue;
    yield (first ? "" : ",") + JSON.stringify({ ...answer, body: (await unpack(raw.body)).toString("utf8") });
    first = false;
  }
  yield "]}\n";
}
