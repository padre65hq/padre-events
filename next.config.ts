import type { NextConfig } from "next";

/**
 * Security headers.
 *
 * The CSP is intentionally tight. `'unsafe-inline'` is present for styles only,
 * because Next.js injects inline <style> for CSS Modules; scripts are limited to
 * self plus the strict-dynamic-free inline bootstrap Next requires.
 * Google Sheets is only ever contacted from the server, so `connect-src` stays
 * same-origin.
 */

/**
 * /event (the photos app) reads private photos straight from Cloudflare R2 with signed URLs
 * (and uploads to it), so the R2 S3 endpoint for this account — and nothing
 * wider — is added to img-src and connect-src when R2 is configured.
 */
const r2Origin = process.env.R2_ACCOUNT_ID ? ` https://${process.env.R2_ACCOUNT_ID}.r2.cloudflarestorage.com` : "";

const csp = [
  "default-src 'self'",
  "base-uri 'self'",
  "form-action 'self'",
  "frame-ancestors 'none'",
  "object-src 'none'",
  // The popup page draws its map from OpenStreetMap raster tiles, so that one
  // host — and only that host — is allowed as an image source. Everything else
  // stays same-origin.
  // cdn.shopify.com: product thumbnails in the pop-up staff tool (/staff).
  `img-src 'self' data: blob: https://tile.openstreetmap.org https://cdn.shopify.com${r2Origin}`,
  "media-src 'self'",
  "font-src 'self' data:",
  "style-src 'self' 'unsafe-inline'",
  `script-src 'self' 'unsafe-inline'${process.env.NODE_ENV === "development" ? " 'unsafe-eval'" : ""}`,
  // Google is only ever contacted server-side, so the browser needs nothing
  // beyond same-origin.
  `connect-src 'self'${r2Origin}`,
  // Production only: the local dev server is plain http, and upgrading its
  // own redirects to https breaks them. The live header is unchanged.
  ...(process.env.NODE_ENV === "production" ? ["upgrade-insecure-requests"] : []),
].join("; ");

const nextConfig: NextConfig = {
  poweredByHeader: false,
  // Loaded only on the server; PGlite (local database) ships WebAssembly.
  serverExternalPackages: ["@electric-sql/pglite", "sharp", "postgres", "heic-decode", "libheif-js"],
  reactStrictMode: true,

  images: {
    // Local media only — nothing is hotlinked from the production sites.
    formats: ["image/avif", "image/webp"],
    deviceSizes: [320, 375, 430, 640, 768, 1024, 1280, 1440, 1920, 2560],
  },

  /**
   * Padre65 × Kiez (17 October 2026) was the site root until 28 Nov 2026; it
   * now answers on /kiez only. The pop-up shop it
   * replaced is archived where it always also lived: /popup, with every one
   * of its asset paths and its API untouched.
   *
   * Rewrites, not redirects, and `beforeFiles` so they are applied before the
   * app router looks for a page. Two things to know:
   *
   *   - The site runs with Next's default `trailingSlash: false`, which
   *     already redirects /popup/ to /popup. A redirect the other way puts
   *     the two in a loop, which is exactly what happened the first time.
   *   - The page's asset paths are absolute (/popup/images/…, /popup/media/…)
   *     so it does not matter which of these URLs it is being served at.
   *
   * /model-search is the same arrangement for the same reasons: a static
   * page in public/, reached without its trailing slash, with absolute asset
   * paths of its own. It also borrows /popup/fonts and six of
   * /popup/images — same origin, so nothing is duplicated.
   */
  /**
   * club.padre65.com is this same deployment answering on a second domain.
   * It serves the club page (public/club/index.html) at its root and the
   * photos app (app/event) at /event. Any other path on that host goes to
   * the same path on events.padre65.com, so the club domain never becomes a
   * second copy of the events site.
   *
   * The photos app answers on the club domain only: its old address,
   * events.padre65.com/social, and events.padre65.com/event both forward
   * there, so its cookies and its origin check only ever see one host.
   */
  async redirects() {
    const club = [{ type: "host" as const, value: "club.padre65.com" }];
    const events = [{ type: "host" as const, value: "events.padre65.com" }];
    return [
      {
        source: "/:path((?!club/|v2(?:/|$)|event(?:/|$)|_next/|favicon\\.ico|icon\\.png|apple-icon\\.png).+)",
        has: club,
        destination: "https://events.padre65.com/:path",
        permanent: false,
      },
      // v2 of the club page lives on club.padre65.com only (Vercel would otherwise serve its folder here).
      { source: "/club/v2", has: events, destination: "https://club.padre65.com/v2", permanent: false },
      { source: "/social", has: events, destination: "https://club.padre65.com/event", permanent: false },
      { source: "/social/:path*", has: events, destination: "https://club.padre65.com/event/:path*", permanent: false },
      { source: "/event", has: events, destination: "https://club.padre65.com/event", permanent: false },
      { source: "/event/:path*", has: events, destination: "https://club.padre65.com/event/:path*", permanent: false },
    ];
  },

  async rewrites() {
    return {
      beforeFiles: [
        // Must come before the root rule below, which would otherwise win.
        { source: "/", has: [{ type: "host", value: "club.padre65.com" }], destination: "/club/index.html" },
        // The club page lives only on club.padre65.com (events.padre65.com/club forwards there, set in
        // the site index). /v2 (28 Nov 2026) is the next version, beside the live one.
        { source: "/v2", has: [{ type: "host", value: "club.padre65.com" }], destination: "/club/v2/index.html" },
        // The events.padre65.com front page is app/page.tsx (since 28 Nov 2026): it lists
        // what is switched on in the site index. The Kiez page stays at /kiez.
        { source: "/kiez", destination: "/kiez/index.html" },
        { source: "/popup", destination: "/popup/index.html" },
        { source: "/model-search", destination: "/model-search/index.html" },
      ],
      afterFiles: [],
      fallback: [],
    };
  },

  async headers() {
    return [
      {
        source: "/:path*",
        headers: [
          { key: "Content-Security-Policy", value: csp },
          { key: "X-Content-Type-Options", value: "nosniff" },
          { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
          { key: "X-Frame-Options", value: "DENY" },
          {
            key: "Permissions-Policy",
            value: "camera=(), microphone=(), geolocation=(), interest-cohort=()",
          },
          {
            key: "Strict-Transport-Security",
            value: "max-age=63072000; includeSubDomains; preload",
          },
          { key: "X-DNS-Prefetch-Control", value: "off" },
        ],
      },
      {
        // Private surfaces must never be cached by a CDN or shared proxy.
        source: "/admin/:path*",
        headers: [
          {
            key: "Cache-Control",
            value: "no-store, no-cache, must-revalidate, private, max-age=0",
          },
        ],
      },
      {
        // Padre65 Social: every response is private to the signed-in guest.
        source: "/event/:path*",
        headers: [
          { key: "Cache-Control", value: "no-store, private, max-age=0" },
          { key: "X-Robots-Tag", value: "noindex, nofollow" },
        ],
      },
      {
        source: "/event",
        headers: [
          { key: "Cache-Control", value: "no-store, private, max-age=0" },
          { key: "X-Robots-Tag", value: "noindex, nofollow" },
        ],
      },
      {
        // Pop-up staff tool: private to signed-in staff, never cached or indexed.
        source: "/staff/:path*",
        headers: [
          { key: "Cache-Control", value: "no-store, private, max-age=0" },
          { key: "X-Robots-Tag", value: "noindex, nofollow" },
        ],
      },
      {
        source: "/staff",
        headers: [
          { key: "Cache-Control", value: "no-store, private, max-age=0" },
          { key: "X-Robots-Tag", value: "noindex, nofollow" },
        ],
      },
      {
        source: "/api/admin/:path*",
        headers: [
          {
            key: "Cache-Control",
            value: "no-store, no-cache, must-revalidate, private, max-age=0",
          },
        ],
      },
    ];
  },
};

export default nextConfig;
