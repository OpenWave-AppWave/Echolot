import { randomBytes, randomUUID } from "node:crypto";
import { hashPassword } from "better-auth/crypto";
import { adminChange, type AdminStep, type Result, type SignedIn } from "@/platform/auth/access";
import { db } from "@/platform/db/client";
import { type Role, session } from "@/platform/db/schema";
import { createInvite } from "./invites";
import { changeRole, deactivateMember, insertMember, reactivateMember } from "./members";
import { newTemporaryPassword, setTemporaryPassword } from "./passwords";

// For the database tests: people, and what one of them does to another through the same check as the actions.

export type Person = { id: string; email: string; password: string };
export const fresh = () => `Gx7-${randomBytes(12).toString("hex")}`;
export const address = (label: string) => `${label}.${randomBytes(5).toString("hex")}@db-test.example`.toLowerCase();

// Hashing takes long by design, so everybody starts with the same password.
const PASSWORD = fresh();
let hash: Promise<string> | undefined;
export async function person(name: string, role: Role = "admin"): Promise<Person> {
  hash ??= hashPassword(PASSWORD);
  const made = { email: address(name), name, hash: await hash, role };
  return { id: await db.transaction((tx) => insertMember(tx, made)), email: made.email, password: PASSWORD };
}

/** A session of an hour, as an action sees it. */
export async function signedIn({ id }: { id: string }): Promise<SignedIn> {
  const sessionId = randomUUID();
  await db.insert(session).values({ id: sessionId, token: randomUUID(), userId: id, expiresAt: new Date(Date.now() + 3_600_000), updatedAt: new Date() });
  return { id, sessionId };
}

export const step = async <T extends object>(by: Person, work: (step: AdminStep) => Promise<Result<T>>, { shared = false, password = by.password as string | null } = {}) => adminChange<T>(await signedIn(by), { password, shared }, work);

export const invite = (by: Person, email: string, role: Role = "member") => step<{ token: string; expiresAt: Date }>(by, (s) => createInvite(s, email, role), { shared: true });
export const setRole = (by: Person, target: Person, role: Role) => step(by, (s) => changeRole(s, target.id, role));
export const remove = (by: Person, target: Person) => step(by, (s) => deactivateMember(s, target.id));
export const restore = (by: Person, target: Person, role: Role = "admin") => step(by, (s) => reactivateMember(s, target.id, role));
/** Sets a temporary password, which is the person's from then on. */
export async function giveTemporary(by: Person, target: Person) {
  const made = await newTemporaryPassword();
  const result = await step<{ password: string }>(by, (s) => setTemporaryPassword(s, target.id, made));
  if (result.ok) target.password = result.password;
  return result;
}

export function must<T extends object>(result: Result<T>): { ok: true } & T {
  if (!result.ok) throw new Error(result.error);
  return result;
}
