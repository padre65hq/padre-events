import type { Metadata } from "next";

import RequestsAdmin from "../../_ui/RequestsAdmin";

export const metadata: Metadata = { title: "Requests" };

export default function RequestsPage() {
  return <RequestsAdmin />;
}
