import type { Metadata } from "next";

import UploadPhotos from "../../_ui/UploadPhotos";

export const metadata: Metadata = { title: "Upload" };

export default function UploadPage() {
  return <UploadPhotos />;
}
