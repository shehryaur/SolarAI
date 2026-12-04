import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  output: "standalone",
  // Dev only: extra hostnames allowed to load the dev server, e.g. your Wi-Fi IP for phone testing
  // (DEV_ORIGINS=10.0.0.5 npm run dev -- -H 0.0.0.0). Ignored by `next build` / production.
  allowedDevOrigins: process.env.DEV_ORIGINS?.split(",").map((s) => s.trim()).filter(Boolean) ?? [],
  serverExternalPackages: ["@google/genai", "@anthropic-ai/sdk"],
  cacheComponents: true,
  partialPrefetching: true,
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
