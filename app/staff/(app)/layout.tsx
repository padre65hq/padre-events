import { currentStaff } from "@/lib/popup-staff/auth";

import { Frame } from "../_ui/bits";
import { PasswordGate } from "../_ui/PasswordGate";

/** One shared password, entered once per phone. The APIs check it too. */
export default async function AppLayout({ children }: { children: React.ReactNode }) {
  const s = await currentStaff();
  if (!s) return <PasswordGate />;
  return <Frame me={{ space: s.space }}>{children}</Frame>;
}
