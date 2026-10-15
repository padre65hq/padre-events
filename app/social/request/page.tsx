import type { Metadata } from "next";

import RequestForm from "../_ui/RequestForm";

export const metadata: Metadata = { title: "Request a profile" };

export default function RequestPage() {
  return <RequestForm />;
}
