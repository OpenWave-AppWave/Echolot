import { type NextRequest, NextResponse } from "next/server";
import { CONSENT_COOKIE, finishConsent } from "@/features/google";
import { memberOrNull } from "@/platform/auth/session";
import { withoutQueryValues } from "@/platform/db/client";

// Where Google sends the browser back. Whatever it says, the person lands on a page of the app.
export async function GET(request: NextRequest) {
  const to = (path: string) => {
    const response = NextResponse.redirect(new URL(path, process.env.BETTER_AUTH_URL));
    response.cookies.set(CONSENT_COOKIE, "", { path: "/api/google", maxAge: 0 });
    return response;
  };
  const session = await memberOrNull();
  if (!session) return to("/sign-in");
  const { siteId, result } = await withoutQueryValues(finishConsent(request.cookies.get(CONSENT_COOKIE)?.value, request.nextUrl.searchParams, session.session.id));
  return to(siteId ? `/sites/${siteId}/connect${result === "signed_in" ? "" : `?google=${result}`}` : "/");
}
