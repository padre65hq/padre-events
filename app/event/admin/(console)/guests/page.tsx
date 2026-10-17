import type { Metadata } from "next";

import GuestsAdmin from "../../_ui/GuestsAdmin";

export const metadata: Metadata = { title: "Guests" };

export default function GuestsPage() {
  return <GuestsAdmin />;
}
