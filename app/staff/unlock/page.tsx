"use client";

import { useEffect, useState } from "react";

import { Logo } from "../_ui/bits";

/**
 * The private setup link is /staff/unlock#<key>. The key sits after the #, so
 * it never reaches a server log; the page posts it once and clears it.
 */
export default function Unlock() {
  const [msg, setMsg] = useState("Setting up this device…");
  useEffect(() => {
    const key = decodeURIComponent(window.location.hash.slice(1));
    history.replaceState(null, "", "/staff/unlock");
    const post = key
      ? fetch("/staff/api/auth/unlock", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ key }),
    })
      : Promise.resolve(null);
    post
      .then(async (r) => {
        if (!r) setMsg("This device isn't set up. Open the setup link you were sent on this phone.");
        else if (r.ok) window.location.replace("/staff");
        else setMsg(((await r.json().catch(() => ({}))) as { message?: string }).message ?? "That didn't work.");
      })
      .catch(() => setMsg("No connection. Try again."));
  }, []);
  return (
    <main className="sr-centre">
      <Logo />
      <p>{msg}</p>
    </main>
  );
}
