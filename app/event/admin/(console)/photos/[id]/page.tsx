import type { Metadata } from "next";

import PhotoEditor from "../../../_ui/PhotoEditor";

export const metadata: Metadata = { title: "Tag photo" };

type Props = { params: Promise<{ id: string }>; searchParams: Promise<Record<string, string | string[] | undefined>> };

export default async function PhotoEditorPage({ params, searchParams }: Props) {
  const { id } = await params;
  const f = (await searchParams).filter;
  // Previous / Next walk the same list the photo was opened from.
  const filter = f === "drafts" || f === "published" || f === "failed" ? f : "all";
  return <PhotoEditor key={id} id={id} filter={filter} />;
}
