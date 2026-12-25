import { getSessionCookie } from "better-auth/cookies";
import { type NextRequest, NextResponse } from "next/server";

/** Pages a signed-out visitor may open. Everything else needs a session, checked for real by `requireMember`. */
const PUBLIC_PATHS = [/^\/sign-in$/, /^\/forgot-password$/, /^\/reset-password\/[^/]+$/, /^\/invite\/[^/]+$/, /^\/connect\/[^/]+$/, /^\/api\/health$/, /* A script to read, the same for everybody. */ /^\/api\/ingest\/install\.sh$/, /* Checks the member or the connect link itself and always answers with a page. */ /^\/api\/google\/callback$/];

/** Scripts run only with this request's nonce (Next.js adds it to its own). React needs eval in development only. */
export function contentSecurityPolicy(nonce: string, dev = process.env.NODE_ENV === "development", https = process.env.BETTER_AUTH_URL?.startsWith("https:")) {
  return [
    "default-src 'self'",
    `script-src 'self' 'nonce-${nonce}' 'strict-dynamic'${dev ? " 'unsafe-eval'" : ""}`,
    "style-src 'self' 'unsafe-inline'",
    "img-src 'self' data: blob:",
    "connect-src 'self'",
    "font-src 'self'",
    "object-src 'none'",
    "base-uri 'none'",
    "form-action 'self'",
    "frame-ancestors 'none'",
    ...(https ? ["upgrade-insecure-requests"] : []),
  ].join("; ");
}

export function proxy(request: NextRequest) {
  const { pathname, search } = request.nextUrl;
  const api = pathname.startsWith("/api/");
  if (!PUBLIC_PATHS.some((path) => path.test(pathname)) && !getSessionCookie(request)) {
    if (api) return NextResponse.json({ error: "unauthorized" }, { status: 401 });
    const signIn = new URL("/sign-in", request.url);
    if (pathname !== "/") signIn.searchParams.set("next", `${pathname}${search}`);
    return NextResponse.redirect(signIn);
  }

  // Lets server-side checks send an expired session back to the page it asked for.
  const headers = new Headers(request.headers);
  headers.set("x-pathname", `${pathname}${search}`);
  // API answers get their policy from next.config.ts.
  if (api) return NextResponse.next({ request: { headers } });

  // Next.js reads the nonce from the request's policy and puts it on its scripts; the layout reads x-nonce.
  const nonce = btoa(crypto.randomUUID());
  const policy = contentSecurityPolicy(nonce);
  headers.set("x-nonce", nonce);
  headers.set("content-security-policy", policy);
  const response = NextResponse.next({ request: { headers } });
  response.headers.set("Content-Security-Policy", policy);
  return response;
}

export const config = {
  // Static files need no check; /api/auth limits its routes and bodies itself (platform/auth/routes.ts), and /api/ingest/logs
  // asks for a token of its own.
  matcher: ["/((?!_next/|api/auth/|api/ingest/logs$|icon\\.svg$).*)"],
};
