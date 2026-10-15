import type { Metadata } from "next";

import ImportGuests from "../../../_ui/ImportGuests";

export const metadata: Metadata = { title: "Import guests" };

type Props = { searchParams: Promise<Record<string, string | string[] | undefined>> };

export default async function ImportPage({ searchParams }: Props) {
  const source = (await searchParams).source === "kiez" ? "kiez" : "csv";
  return <ImportGuests key={source} source={source} />;
}
