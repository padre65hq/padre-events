import type { MetadataRoute } from "next";

/**
 * robots.txt for events.padre65.com and club.padre65.com. Staff, admin and the
 * photos app stay out of search results; hidden pages answer "not found" anyway.
 */
export default function robots(): MetadataRoute.Robots {
  return {
    rules: [
      {
        userAgent: "*",
        allow: "/",
        disallow: ["/admin", "/index", "/site-index", "/staff", "/event", "/api/", "/kiez-guestlist"],
      },
    ],
  };
}
