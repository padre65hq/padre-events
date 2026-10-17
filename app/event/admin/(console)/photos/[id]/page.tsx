import type { Metadata } from "next";

import PhotoEditor from "../../../_ui/PhotoEditor";

export const metadata: Metadata = { title: "Tag photo" };

type Props = { params: Promise<{ id: string }> };

export default async function PhotoEditorPage({ params }: Props) {
  const { id } = await params;
  return <PhotoEditor id={id} />;
}
