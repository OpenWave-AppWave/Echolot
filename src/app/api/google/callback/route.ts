import { type NextRequest, NextResponse } from "next/server";
import { CONSENT_COOKIE, finishConsent, finishLinkConsent, isLinkReturn, LINK_CONSENT_COOKIE } from "@/features/google";
import { memberOrNull } from "@/platform/auth/session";
import { withoutQueryValues } from "@/platform/db/client";
import { allow, clientIp } from "@/platform/net/rate-limit";

const outcome = (result: string) => (result === "signed_in" ? "" : `?google=${result}`);

// Where Google sends the browser back. Whatever it says, the person lands on a page of the app.
export async function GET(request: NextRequest) {
  const query = request.nextUrl.searchParams;
  const to = (path: string, cookie = CONSENT_COOKIE) => {
    const response = NextResponse.redirect(new URL(path, process.env.BETTER_AUTH_URL));
    response.cookies.set(cookie, "", { path: "/api/google", maxAge: 0 });
    return response;
  };
  if (isLinkReturn(query)) {
    // The owner of a website, with a connect link and no session. Without the cookie nobody knows which link it was.
    const cookie = allow(`link-use:${clientIp(request.headers)}`, 60, 15 * 60_000) ? request.cookies.get(LINK_CONSENT_COOKIE)?.value : undefined;
    const { token, result } = await withoutQueryValues(finishLinkConsent(cookie, query));
    return to(token ? `/connect/${token}${outcome(result)}` : "/connect/unknown", LINK_CONSENT_COOKIE);
  }
  const session = await memberOrNull();
  if (!session) return to("/sign-in");
  const { siteId, result } = await withoutQueryValues(finishConsent(request.cookies.get(CONSENT_COOKIE)?.value, query, session.session.id));
  return to(siteId ? `/sites/${siteId}/connect${outcome(result)}` : "/");
}
