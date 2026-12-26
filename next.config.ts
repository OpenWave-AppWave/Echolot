import type { NextConfig } from "next";
import createNextIntlPlugin from "next-intl/plugin";

const withNextIntl = createNextIntlPlugin("./src/i18n/request.ts");

const nextConfig: NextConfig = {
  output: "standalone",
  // Server Action arguments will include passwords and API keys: never print them in development logs.
  logging: { serverFunctions: false },
  poweredByHeader: false,
  // No page uses next/image: the optimizer would decode images for anybody who asks.
  images: { unoptimized: true },
  // It is read from the disk while the app runs.
  outputFileTracingIncludes: { "/api/ingest/install.sh": ["./src/features/bot-logs/install.sh"] },
  // Addresses of pages that moved; the query stays.
  async redirects() {
    return [
      { source: "/sites/:id/answers", destination: "/sites/:id/ai/answers", permanent: false },
      { source: "/sites/:id/settings/facts", destination: "/sites/:id/facts", permanent: false },
      { source: "/sites/:id/ai/names", destination: "/sites/:id/ai/said", permanent: false },
      { source: "/sites/:id/ai", has: [{ type: "query", key: "figure", value: "domain_answers" }], destination: "/sites/:id/ai/cited", permanent: false },
    ];
  },
  async headers() {
    return [
      {
        // Pages get a nonce-based Content-Security-Policy from src/proxy.ts.
        source: "/:path*",
        headers: [
          { key: "X-Frame-Options", value: "DENY" },
          { key: "Referrer-Policy", value: "same-origin" },
          { key: "X-Content-Type-Options", value: "nosniff" },
          { key: "Strict-Transport-Security", value: "max-age=63072000; includeSubDomains" },
          { key: "Permissions-Policy", value: "microphone=(), camera=(), geolocation=()" },
        ],
      },
      {
        // API answers are data: nothing served here may run code. A route's own header would lose to this one.
        source: "/api/:path*",
        headers: [{ key: "Content-Security-Policy", value: "default-src 'none'; frame-ancestors 'none'; sandbox" }],
      },
    ];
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

export default withNextIntl(nextConfig);
