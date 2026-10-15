import type { Metadata } from "next";

import ImportGuests from "../../../_ui/ImportGuests";

export const metadata: Metadata = { title: "Import guests" };

export default function ImportPage() {
  return <ImportGuests />;
}
