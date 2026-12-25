import { sign } from "node:crypto";
import { z } from "zod";
import { GoogleError } from "./errors";
import { postToken, SCOPES, TOKEN_AUDIENCE } from "./http";

export type ServiceAccount = { email: string; privateKey: string };
export type OauthClient = { id: string; secret: string };

const part = (value: object) => Buffer.from(JSON.stringify(value)).toString("base64url");

/** What the service account signs to prove it is itself (RS256). */
export function assertionFor({ email, privateKey }: ServiceAccount, now = Date.now()) {
  const at = Math.floor(now / 1000);
  const unsigned = `${part({ alg: "RS256", typ: "JWT" })}.${part({ iss: email, scope: `${SCOPES.ga4} ${SCOPES.gsc}`, aud: TOKEN_AUDIENCE, iat: at, exp: at + 3600 })}`;
  return `${unsigned}.${sign("RSA-SHA256", Buffer.from(unsigned), privateKey).toString("base64url")}`;
}

function read<T>(schema: z.ZodType<T>, value: unknown): T {
  const parsed = schema.safeParse(value);
  if (!parsed.success) throw new GoogleError("not_understood");
  return parsed.data;
}
const ACCESS = z.object({ access_token: z.string().min(1) });

export async function serviceToken(account: ServiceAccount): Promise<string> {
  try {
    return read(ACCESS, await postToken({ grant_type: "urn:ietf:params:oauth:grant-type:jwt-bearer", assertion: assertionFor(account) })).access_token;
  } catch (error) {
    // For a key file the same answer means that the key or the account is gone.
    if (error instanceof GoogleError && error.auth) throw new GoogleError("google_key_refused");
    throw error;
  }
}

const asClient = ({ id, secret }: OauthClient) => ({ client_id: id, client_secret: secret });

export async function refreshedToken(client: OauthClient, refreshToken: string): Promise<string> {
  return read(ACCESS, await postToken({ grant_type: "refresh_token", refresh_token: refreshToken, ...asClient(client) })).access_token;
}

const SIGNED = z.object({ refresh_token: z.string().min(1), id_token: z.string().min(1) });
const CLAIMS = z.object({ email: z.email() });

/** The code of one sign-in for a lasting token and the address of who signed in. */
export async function exchangeCode(client: OauthClient, code: string, verifier: string, redirectUri: string) {
  const got = read(SIGNED, await postToken({ grant_type: "authorization_code", code, code_verifier: verifier, redirect_uri: redirectUri, ...asClient(client) }));
  // Straight from the token endpoint over TLS, so its signature says nothing new.
  let claims: unknown;
  try {
    claims = JSON.parse(Buffer.from(got.id_token.split(".")[1] ?? "", "base64url").toString("utf8"));
  } catch {
    throw new GoogleError("not_understood");
  }
  return { refreshToken: got.refresh_token, email: read(CLAIMS, claims).email };
}
