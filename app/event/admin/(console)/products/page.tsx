import type { Metadata } from "next";

import ProductsAdmin from "../../_ui/ProductsAdmin";

export const metadata: Metadata = { title: "Products" };

export default function ProductsPage() {
  return <ProductsAdmin />;
}
