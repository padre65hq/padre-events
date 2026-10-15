import type { Metadata } from "next";

import PhotosAdmin from "../../_ui/PhotosAdmin";

export const metadata: Metadata = { title: "Photos" };

type Props = { searchParams: Promise<Record<string, string | string[] | undefined>> };

export default async function PhotosPage({ searchParams }: Props) {
  const f = (await searchParams).filter;
  const filter = f === "published" || f === "failed" || f === "all" ? f : "drafts";
  return <PhotosAdmin initialFilter={filter} />;
}
