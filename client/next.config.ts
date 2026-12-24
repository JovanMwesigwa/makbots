import type { NextConfig } from "next";

// PostHog is proxied through /ingest, in the region of NEXT_PUBLIC_POSTHOG_HOST (us or eu).
const posthogHost = new URL(process.env.NEXT_PUBLIC_POSTHOG_HOST?.trim() || "https://us.i.posthog.com").hostname;
const posthogAssetsHost = posthogHost.replace(".i.posthog.com", "-assets.i.posthog.com");

const nextConfig: NextConfig = {
  /* config options here */
  cacheComponents: true,
  partialPrefetching: true,
  async rewrites() {
    return [
      { source: "/ingest/static/:path*", destination: `https://${posthogAssetsHost}/static/:path*` },
      { source: "/ingest/array/:path*", destination: `https://${posthogAssetsHost}/array/:path*` },
      { source: "/ingest/:path*", destination: `https://${posthogHost}/:path*` },
    ];
  },
  // PostHog's API paths end in a slash; don't redirect them.
  skipTrailingSlashRedirect: true,
  // The receipt image's font, read from disk at runtime (src/server/image-fonts.ts).
  outputFileTracingIncludes: {
    "/api/receipts/*": ["./assets/fonts/*.woff"],
  },
  turbopack: {
    rules: {
      "*.css": {
        loaders: ["@tailwindcss/turbopack"],
        as: "*.css",
      },
    },
  },
};

export default nextConfig;
