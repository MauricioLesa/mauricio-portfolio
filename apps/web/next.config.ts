import path from "node:path";
import type { NextConfig } from "next";
import { ADMIN_CACHE_CONTROL, API_CACHE_CONTROL, CV_PDF_CACHE_CONTROL, EVALS_CACHE_CONTROL, PAGE_CACHE_CONTROL } from "./src/shared/cache";
import { CV_PDF } from "./src/shared/cv";

const nextConfig: NextConfig = {
  // Self-contained server bundle for Lambda (packaged by scripts/package-lambda.ts, T034).
  output: "standalone",
  // The site is an npm workspace (apps/web) and its dependencies are installed at the repository root,
  // so tracing and Turbopack both start there. The standalone output keeps that layout:
  // apps/web/server.js and node_modules/ at its top (scripts/package-lambda.ts packages it as is).
  outputFileTracingRoot: path.join(__dirname, "../.."),
  // No `X-Powered-By: Next.js` response header: it tells visitors nothing and advertises the stack.
  poweredByHeader: false,
  cacheComponents: true,
  partialPrefetching: true,
  // T048: CloudFront follows the origin's Cache-Control (infra/lib/portfolio-stack.ts). Everything
  // except /evals, the API and `/_next/*` gets the page policy: the content pages, the assistant page,
  // robots.txt, the sitemap and unknown URLs (Next.js keeps its own no-store on most 404s). None of
  // them depends on the visitor. `/_next/*` is left out because Next.js sets immutable caching on
  // its hashed assets itself. Later entries win, so the /evals rule (it changes with each recorded
  // eval run, T100), the CV PDF rule (T127), the API rule and the admin rule (T062) come after the catch-all.
  async headers() {
    return [
      { source: "/:path((?!_next/).*)", headers: [{ key: "Cache-Control", value: PAGE_CACHE_CONTROL }] },
      { source: "/evals", headers: [{ key: "Cache-Control", value: EVALS_CACHE_CONTROL }] },
      { source: CV_PDF.href, headers: [{ key: "Cache-Control", value: CV_PDF_CACHE_CONTROL }] },
      {
        source: "/api/:path*",
        headers: [
          { key: "Cache-Control", value: API_CACHE_CONTROL },
          // Keeps API responses out of search results when a crawler ignores robots.txt.
          { key: "X-Robots-Tag", value: "noindex" },
        ],
      },
      {
        source: "/admin/:path*",
        headers: [
          { key: "Cache-Control", value: ADMIN_CACHE_CONTROL },
          { key: "X-Robots-Tag", value: "noindex, nofollow" },
          { key: "Referrer-Policy", value: "no-referrer" },
        ],
      },
    ];
  },
  turbopack: {
    root: path.join(__dirname, "../.."),
    rules: {
      "*.css": {
        loaders: ["@tailwindcss/turbopack"],
        as: "*.css",
      },
    },
  },
};

export default nextConfig;
