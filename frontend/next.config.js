// Production API origin. Committed on purpose so a production build (including
// Cloudflare Workers Builds) works with no dashboard configuration. Override
// with BACKEND_URL for staging or local production builds, e.g.
//   BACKEND_URL=http://127.0.0.1:8002 npm run build
const PRODUCTION_BACKEND = "https://firstaidpro-api.onrender.com";

/** @type {import('next').NextConfig} */
const nextConfig = {
  reactStrictMode: true,
  images: {
    // Catalogue photography is pre-sized (1200px JPEGs in /public/images) and
    // the Cloudflare Workers target has no Cloudflare Images binding, so let the
    // browser fetch the originals instead of running the optimiser at the edge.
    unoptimized: true,
    dangerouslyAllowSVG: true,
    contentSecurityPolicy: "default-src 'self'; script-src 'none'; sandbox;",
    remotePatterns: [{ protocol: "https", hostname: "picsum.photos" }, { protocol: "https", hostname: "**" }],
  },
  async rewrites() {
    const fallback = process.env.NODE_ENV === "production" ? PRODUCTION_BACKEND : "http://localhost:8002";
    const backend = (process.env.BACKEND_URL || fallback).replace(/\/+$/, "");
    return [
      { source: "/api/v1/:path*", destination: `${backend}/api/v1/:path*` },
      { source: "/health", destination: `${backend}/health` },
    ];
  },
};
module.exports = nextConfig;
