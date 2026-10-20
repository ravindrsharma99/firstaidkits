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
    const backend = process.env.BACKEND_URL || "http://localhost:8002";
    return [
      { source: "/api/v1/:path*", destination: `${backend}/api/v1/:path*` },
      { source: "/health", destination: `${backend}/health` },
    ];
  },
};
module.exports = nextConfig;
