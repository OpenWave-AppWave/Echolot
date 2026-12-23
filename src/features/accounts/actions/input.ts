import { z } from "zod";

/** The person's own password as typed; anything longer than a password can be is a wrong one. */
export const ownPassword = z.string().max(1024).catch("");
export const personId = z.string().min(1).max(100);
export type FormState = { ok?: boolean; error?: string };
