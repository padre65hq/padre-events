import { cookies } from "next/headers";
import { NextResponse } from "next/server";

import { ADMIN_COOKIE, verifySession } from "@/lib/admin-session";
import generated from "@/lib/site-index/routes.generated.json";
import {
  applyChange,
  cleanPath,
  cleanTarget,
  isProtected,
  listSettings,
  type Change,
  type Host,
} from "@/lib/site-index/store";

/**
 * The site index's own API: read the settings, and change one address at a time.
 * Admin session required (the same password as /admin).
 */

export const dynamic = "force-dynamic";

async function signedIn(): Promise<boolean> {
  return verifySession((await cookies()).get(ADMIN_COOKIE)?.value);
}

const noStore = { "cache-control": "no-store" };

export async function GET() {
  if (!(await signedIn())) return NextResponse.json({ error: "Sign in first." }, { status: 401, headers: noStore });
  return NextResponse.json({ settings: await listSettings() }, { headers: noStore });
}

export async function POST(request: Request) {
  if (!(await signedIn())) return NextResponse.json({ error: "Sign in first." }, { status: 401, headers: noStore });

  const body = (await request.json().catch(() => null)) as Record<string, unknown> | null;
  const action = String(body?.action ?? "");
  const host = body?.host === "club" ? "club" : body?.host === "events" ? "events" : null;
  const path = cleanPath(String(body?.path ?? ""));
  if (!host || !path) return NextResponse.json({ error: "That address isn't valid." }, { status: 400, headers: noStore });
  if (isProtected(path)) {
    return NextResponse.json({ error: "The index and the admin sign-in can't be changed here." }, { status: 400, headers: noStore });
  }

  let change: Change;
  if (action === "hide" || action === "show" || action === "clear") {
    change = { action, host: host as Host, path };
  } else if (action === "redirect" || action === "move") {
    const target = action === "move" ? cleanPath(String(body?.target ?? "")) : cleanTarget(String(body?.target ?? ""));
    if (!target) {
      const hint = action === "move" ? "a path starting with /, like /december" : "a path like /kiez or a full https:// link";
      return NextResponse.json({ error: `Enter ${hint}.` }, { status: 400, headers: noStore });
    }
    if (target === path) return NextResponse.json({ error: "That's the same address." }, { status: 400, headers: noStore });
    // Moving only works for a single page: one with subpages (like /event) or the front
    // page would leave its subpages and sign-in behind.
    const hasSubpages = (generated.routes as { host: string; path: string }[]).some(
      (r) => r.host === host && r.path.startsWith(path + "/"),
    );
    if (action === "move" && (path === "/" || hasSubpages)) {
      return NextResponse.json(
        { error: "This page has pages under it, so it can't be moved. Add a redirect to it instead." },
        { status: 400, headers: noStore },
      );
    }
    if (action === "move" && isProtected(target)) {
      return NextResponse.json({ error: "That address is reserved." }, { status: 400, headers: noStore });
    }
    change = { action, host: host as Host, path, target };
  } else {
    return NextResponse.json({ error: "Unknown action." }, { status: 400, headers: noStore });
  }

  await applyChange(change);
  return NextResponse.json({ settings: await listSettings() }, { headers: noStore });
}
