import type { OwnerQuestion } from "./data";

// The shape of the brief's own words. They are ours, published with the code: no client, no real firm.

export const PHASES = ["F0", "F3", "F4", "F5", "F6", "F7", "F8"] as const;
export type PhaseKey = (typeof PHASES)[number];
export const SITE_PLATFORMS = ["neutral", "nextjs", "wordpress"] as const;
export type Instruction = (typeof SITE_PLATFORMS)[number];
export type Phase = { title: string; goal: string; steps: string[]; /** How to do it on this kind of website. */ where: Record<Instruction, string[]>; gate: string };
/** Values come ready to be put into a sentence: what the website gave is already marked as such. */
export type Filled = { address: string; brand: string; market: string; language: string; services: string };

export type BriefText = {
  title: string;
  howToRead: string[];
  platform: Record<Instruction, string>;
  heading: Record<"facts" | "questions" | "queue" | "access" | "competitors" | "phases" | "notChecked" | "antiPatterns", string>;
  dates: (values: { zero: string; today: string }) => string;
  partial: string;
  readLater: (date: string) => string;
  readAgain: (date: string) => string;
  recounted: (date: string) => string;
  facts: { help: (today: string) => string; none: string; allDisputed: string; columns: [string, string, string, string, string]; website: (address: string, date: string) => string; owner: (reference: string, date: string) => string; document: (reference: string, date: string) => string };
  questions: { disagree: string; unconfirmed: string; missing: string; tasks: string; gone: string; none: string; confirmed: (date: string) => string; differs: (name: string) => string; isItRight: (value: string, source: string) => string; owner: Record<OwnerQuestion["key"], string> };
  queue: { help: (today: string) => string; noScore: string; place: string; state: string; found: string; values: string; fresh: string; ask: string; guess: string };
  access: { help: (date: string) => string; none: string; points: (points: string) => string; state: Record<"confirmed" | "hypothesis" | "needs_access" | "unknown" | "noted" | "good", string> };
  competitors: { help: string; none: string };
  notChecked: string;
  antiPatterns: string[];
  /** The model of the website's data, for the phase of code. */
  model: string;
  decisions: { columns: [string, string, string, string]; example: string };
  blank: (what: string) => string;
  reviewersHelp: string;
  reviewers: (values: Filled) => { name: string; prompt: string }[];
  qa: (values: Filled) => string[];
  phases: Record<PhaseKey, Phase>;
  labels: { goal: string; steps: string; where: string; gate: string };
};
