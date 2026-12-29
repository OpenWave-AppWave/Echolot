// What the forms of an article may do. The route makes the actions, because the material comes from other features.

type Done = { ok: true } | { ok: false; error: string };
export type Answer = { key: string; answer: string; isUnknown: boolean };
export type TextForm = { version: number; title: string; description: string; author: string; body: string };
export type ArticleActions = {
  saveAnswers(siteId: string, id: string, answers: Answer[]): Promise<Done>;
  saveText(siteId: string, id: string, text: TextForm): Promise<Done>;
  addSource(siteId: string, id: string, source: { url: string; quote: string }): Promise<Done>;
  dropSource(siteId: string, id: string, sourceId: string): Promise<Done>;
  vouch(siteId: string, id: string, sentence: string): Promise<Done>;
  approve(siteId: string, id: string, version: number): Promise<Done>;
  revise(siteId: string, id: string): Promise<Done>;
  close(siteId: string, id: string, closing: { reason: string; note: string }): Promise<Done>;
  /** Starts the worker: it writes the draft, reads the text or looks for it at an address. */
  work(siteId: string, id: string, does: "write" | "read" | "find", url?: string): Promise<Done>;
};
export type StartAction = (siteId: string, topicId: string) => Promise<{ ok: true; id: string } | { ok: false; error: string; page?: string }>;
