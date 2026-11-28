import { NextResponse, type NextRequest } from "next/server";

import { decide, hostOf, NOT_FOUND_HTML } from "@/lib/site-index/rules";

/**
 * Runs before every request.
 *
 * 1. Site index settings (events.padre65.com/index): an address can be hidden,
 *    forwarded somewhere else, or moved to a new address; addresses that don't exist
 *    go to their domain's front page. See lib/site-index/.
 * 2. First-pass redirect for unauthenticated traffic hitting /admin.
 *
 * (2) is a convenience, NOT the security boundary. It only checks that a session
 * cookie is present and well-formed enough to be worth trying — the signature and
 * expiry are verified server-side on every admin page and every admin API route
 * (see lib/admin-session.ts).
 */
const ADMIN_COOKIE = "padre65_admin";

export async function proxy(request: NextRequest) {
  const { pathname } = request.nextUrl;

  // events.padre65.com/index is the easy-to-remember address of the site index. Vercel
  // treats /index as the front page, so the page itself lives at /site-index.
  if (pathname === "/index") return NextResponse.redirect(new URL("/site-index", request.url), 307);

  const hostHeader = (request.headers.get("host") ?? "").toLowerCase().split(":")[0];
  const strict = hostHeader === "events.padre65.com" || hostHeader === "club.padre65.com";
  const decision = await decide(hostOf(hostHeader), pathname, strict);
  if (decision.type === "hide") {
    return new NextResponse(NOT_FOUND_HTML, {
      status: 404,
      headers: { "content-type": "text/html; charset=utf-8", "cache-control": "no-store", "x-robots-tag": "noindex" },
    });
  }
  if (decision.type === "redirect") {
    const to = new URL(decision.to, request.url);
    if (decision.keepQuery) to.search = request.nextUrl.search;
    return NextResponse.redirect(to, 307);
  }
  if (decision.type === "rewrite") {
    const url = request.nextUrl.clone();
    url.pathname = decision.to;
    return NextResponse.rewrite(url);
  }

  if (!pathname.startsWith("/admin")) return NextResponse.next();

  const isLoginRoute = pathname === "/admin/login";
  const cookie = request.cookies.get(ADMIN_COOKIE)?.value ?? "";
  const looksSignedIn = cookie.includes(".") && cookie.length > 16;

  if (!looksSignedIn && !isLoginRoute) {
    const url = request.nextUrl.clone();
    url.pathname = "/admin/login";
    url.search = "";
    return NextResponse.redirect(url);
  }

  if (looksSignedIn && isLoginRoute && !request.nextUrl.searchParams.get("next")) {
    const url = request.nextUrl.clone();
    url.pathname = "/admin";
    url.search = "";
    return NextResponse.redirect(url);
  }

  return NextResponse.next();
}

export const config = {
  // Everything except Next's own build files and the site icons. API routes answer
  // with a status code, never a login redirect (see the /admin check above).
  matcher: ["/((?!_next/|favicon\\.ico|icon\\.png|apple-icon\\.png).*)"],
};
