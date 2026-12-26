import { inArray } from "drizzle-orm";
import { adminChange, type AdminStep, type Result, type SignedIn } from "@/platform/auth/access";
import { db } from "@/platform/db/client";
import { appSetting } from "@/platform/db/schema";
import { allow } from "@/platform/net/rate-limit";
import { checkLogin, currentLogin, keepBalance, type LoginCheck, resume, saveLogin } from "@/platform/providers/dataforseo";
import { resumeProvider } from "@/platform/providers/errors";
import { checkOauthClient, checkServiceAccount, googleConnection, type OauthClient, parseKeyFile, saveOauthClient, saveServiceAccount } from "@/platform/providers/google";
import { checkKey, checkModel, current, type KeyCheck, latestCheck, listModels, type Model, saveConnection } from "@/platform/providers/openrouter";

/** Whether an admin is still to be shown the tools: none was ever connected here and nobody skipped the screen. */
export async function toolsWait() {
  if ((await currentLogin()) || (await current()).key) return false;
  const google = await googleConnection();
  if (google.account.from || google.client.from) return false;
  const rows = await db.select({ name: appSetting.name }).from(appSetting).where(inArray(appSetting.name, ["dataforseo", "openrouter", "google_account", "google_oauth", "tools_skipped"]));
  return rows.length === 0;
}

export async function skipTools(step: AdminStep): Promise<Result> {
  await step.tx.insert(appSetting).values({ name: "tools_skipped", value: "{}", updatedById: step.id }).onConflictDoNothing();
  return { ok: true };
}

/** `detail`: the reason, as the provider gave it. `model`: the one it is about, when it is about one. */
type ToolRefused = { ok: false; error: "tool_refused"; detail: string; model?: string };
const refused = (detail: string, model?: string): ToolRefused => ({ ok: false, error: "tool_refused", detail, ...(model && { model }) });

/** Asks the provider before anything is stored; only credentials that work are. */
export async function saveDataforseo(input: { login: string; password: string }, by: SignedIn, ownPassword: string): Promise<Result | ToolRefused> {
  const checked = await checkLogin(input, 15_000);
  if (!checked.ok) return refused(checked.code);
  // Asked after the provider's answer: credentials mistyped a few times must not use up the tries of the own password.
  return adminChange(by, { password: ownPassword }, async (step) => {
    await saveLogin(step, input, checked.balance);
    return { ok: true };
  });
}

/** What the provider says now, for a page that is already shown; null when it was asked often enough. */
export async function askTool(): Promise<LoginCheck | null> {
  const login = await currentLogin();
  // The call is free. The limit is for a page that reloads without end, not for a team that looks at it.
  if (!login || !allow("key-check:page", 60, 60_000)) return null;
  const checked = await checkLogin(login, 5_000);
  if (checked.ok) await keepBalance(checked.balance);
  return checked;
}

/** Lets work go on once the free check passes; otherwise the reason stays, and the work with it. */
export async function resumeDataforseo(by: SignedIn, seen: string): Promise<Result | ToolRefused> {
  const login = await currentLogin();
  const checked = login ? await checkLogin(login, 15_000) : ({ ok: false, code: "not_connected" } as const);
  if (!checked.ok) return refused(checked.code);
  await keepBalance(checked.balance);
  if (checked.balance.amount <= 0) return refused("no_balance");
  return adminChange(by, { password: null }, (step) => resume(step, seen));
}

/** The other reasons are about the key or the account, whichever model was asked. */
const ABOUT_MODEL = ["no_private_provider", "model_changed", "wrong_shape", "model_refused", "answer_cut", "request_refused", "content_blocked"];

/**
 * `key` left out: the one in use stays, and so no password is asked. The free check of the key comes first, then one tiny
 * paid question to each model; only what passed is stored. A model that is new for reading must have been compared with a
 * person first, which takes a key: so `reading` null saves the key alone and leaves the models as they are. `writing` null:
 * the same model as for reading.
 */
export async function saveOpenrouter(input: { key?: string; reading: string | null; writing: string | null }, by: SignedIn, ownPassword: string): Promise<Result | ToolRefused> {
  if (input.reading === null) return input.key && input.writing === null ? saveKey(input.key, by, ownPassword) : refused("model_not_chosen");
  const [now, listed] = await Promise.all([current(), listModels({ now: true })]);
  const key = input.key ?? now.key;
  if (!key) return refused("not_connected");
  // While the list cannot be read, the models that are saved already may stay.
  const find = (id: string): Model | undefined => {
    const model = (listed ?? [now.reading, now.writing]).find((one) => one?.id === id);
    return model ? { id: model.id, canonical: model.canonical, reasoning: model.reasoning, expires: model.expires } : undefined;
  };
  const reading = find(input.reading);
  const writing = input.writing === null || input.writing === input.reading ? null : find(input.writing);
  if (!reading || writing === undefined) return listed ? refused("model_unavailable", reading ? input.writing! : input.reading) : refused("models_unreadable");
  const checked = await checkKey(key, 15_000);
  if (!checked.ok) return refused(checked.code);
  // What is saved already goes on working, also when it was saved before there were checks.
  if (now.reading?.id !== reading.id || now.reading.canonical !== reading.canonical) {
    const check = await latestCheck(reading);
    if (!check) return refused("model_not_checked", reading.id);
    if (!check.enough) return refused("model_below_threshold", reading.id);
  }
  for (const model of writing ? [reading, writing] : [reading]) {
    const tried = await checkModel(key, model);
    if (!tried.ok) return refused(tried.code, ABOUT_MODEL.includes(tried.code) ? model.id : undefined);
  }
  return adminChange(by, { password: input.key ? ownPassword : null }, async (step) => {
    await saveConnection(step, { key: input.key, reading, writing });
    return { ok: true };
  });
}

async function saveKey(key: string, by: SignedIn, ownPassword: string): Promise<Result | ToolRefused> {
  const [checked, { reading, writing }] = await Promise.all([checkKey(key, 15_000), current()]);
  if (!checked.ok) return refused(checked.code);
  return adminChange(by, { password: ownPassword }, async (step) => {
    await saveConnection(step, { key, reading, writing });
    return { ok: true };
  });
}

/** The free check of the key for a page that is already shown; null when it was asked often enough. */
export async function askOpenrouter(): Promise<KeyCheck | null> {
  const { key } = await current();
  if (!key || !allow("key-check:page:openrouter", 60, 60_000)) return null;
  return checkKey(key, 5_000);
}

/**
 * The balance of the account cannot be seen with this key, so after "no credits" the person is believed. A model that
 * another one now answers for has to be saved again.
 */
export async function resumeOpenrouter(by: SignedIn, seen: string): Promise<Result | ToolRefused> {
  const { key, reading, writing } = await current();
  if (!key) return refused("not_connected");
  if (!reading) return refused("model_not_chosen");
  const [checked, listed] = await Promise.all([checkKey(key, 15_000), listModels({ now: true })]);
  if (!checked.ok) return refused(checked.code);
  if (checked.left !== null && checked.left <= 0) return refused("key_limit");
  if (!listed) return refused("models_unreadable");
  for (const model of [reading, writing]) {
    const found = model && listed.find(({ id }) => id === model.id);
    if (model && !found) return refused("model_unavailable", model.id);
    if (model && found && found.canonical !== model.canonical) return refused("model_changed", model.id);
  }
  return adminChange(by, { password: null }, (step) => resumeProvider(step, "openrouter", seen));
}

/** The key file of a service account. Only a key that Google gives a token for is stored. */
export async function saveGoogleKey(file: string, by: SignedIn, ownPassword: string): Promise<Result | ToolRefused> {
  const account = parseKeyFile(file);
  if (!account) return refused("key_file_invalid");
  const checked = await checkServiceAccount(account);
  if (!checked.ok) return refused(checked.code);
  return adminChange(by, { password: ownPassword }, async (step) => {
    await saveServiceAccount(step, account);
    return { ok: true };
  });
}

/** The same for an OAuth client of the instance's own. */
export async function saveGoogleClient(client: OauthClient, by: SignedIn, ownPassword: string): Promise<Result | ToolRefused> {
  const checked = await checkOauthClient(client);
  if (!checked.ok) return refused(checked.code);
  return adminChange(by, { password: ownPassword }, async (step) => {
    await saveOauthClient(step, client);
    return { ok: true };
  });
}
