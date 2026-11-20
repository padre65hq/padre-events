"use client";

import Link from "next/link";

import { useOpenRequests } from "../_ui/bits";

export default function Home() {
  const open = useOpenRequests();
  return (
    <nav className="sr-tiles" aria-label="Start">
      <Link href="/staff/stock" className="sr-tile">
        Stock
      </Link>
      <Link href="/staff/customer" className="sr-tile">
        Customer Details
      </Link>
      <Link href="/staff/requests" className="sr-tile">
        Requests
        {open > 0 && <span className="sr-badge">{open}</span>}
      </Link>
    </nav>
  );
}
