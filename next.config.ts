import type { NextConfig } from "next";
import { API_CACHE_CONTROL, EVALS_CACHE_CONTROL, PAGE_CACHE_CONTROL } from "./src/shared/cache";

const nextConfig: NextConfig = {
  // Self-contained server bundle for Lambda (packaged by scripts/package-lambda.ts, T034).
  output: "standalone",
  // No `X-Powered-By: Next.js` response header: it tells visitors nothing and advertises the stack.
  poweredByHeader: false,
  cacheComponents: true,
  partialPrefetching: true,
  // T048: CloudFront follows the origin's Cache-Control (infra/lib/portfolio-stack.ts). Everything
  // except /evals, the API and `/_next/*` gets the page policy: the content pages, the assistant page,
  // robots.txt, the sitemap and unknown URLs (Next.js keeps its own no-store on most 404s). None of
  // them depends on the visitor. `/_next/*` is left out because Next.js sets immutable caching on
  // its hashed assets itself. Later entries win, so the /evals rule (it changes with each recorded
  // eval run, T100) and the API rule come after the catch-all.
  async headers() {
    return [
      { source: "/:path((?!_next/).*)", headers: [{ key: "Cache-Control", value: PAGE_CACHE_CONTROL }] },
      { source: "/evals", headers: [{ key: "Cache-Control", value: EVALS_CACHE_CONTROL }] },
      {
        source: "/api/:path*",
        headers: [
          { key: "Cache-Control", value: API_CACHE_CONTROL },
          // robots.txt keeps crawlers that honour it out of /api/; this keeps any API response that
          // is fetched anyway (the CV PDF, for example) out of search results.
          { key: "X-Robots-Tag", value: "noindex" },
        ],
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

export default nextConfig;
