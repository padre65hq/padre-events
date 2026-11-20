import { openAccess } from "@/lib/popup-staff/auth";

import { Frame } from "../_ui/bits";

/** Open to anyone with the link. Setup has its own lock (setup/layout.tsx). */
export default async function AppLayout({ children }: { children: React.ReactNode }) {
  const s = await openAccess();
  return <Frame me={{ space: s.space }}>{children}</Frame>;
}
