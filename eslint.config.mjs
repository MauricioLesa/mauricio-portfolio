import { defineConfig, globalIgnores } from "eslint/config";
import nextVitals from "eslint-config-next/core-web-vitals";
import nextTs from "eslint-config-next/typescript";

// T004: import boundaries. Flat config keeps only the last `no-restricted-imports` that matches a
// file, so each block below lists every restriction for its files.

/** (a) The server modules stay framework-free, so they can be unit-tested and reused by scripts. */
const NO_FRAMEWORK = [
  { group: ["next", "next/*", "react", "react-dom", "react-dom/*"], message: "src/server/** must not depend on Next.js or React." },
];

/** (b) Only the content module reads files; everything else goes through `@/server/content`. */
const NO_FILE_ACCESS = [
  { group: ["fs", "node:fs", "fs/*", "node:fs/*", "gray-matter"], message: "Read content through @/server/content." },
  { regex: "(^|/)content/.+\\.(mdx?|json)$", message: "Read content through @/server/content." },
];

const restrict = (patterns) => ["error", { patterns }];

const eslintConfig = defineConfig([
  ...nextVitals,
  ...nextTs,
  {
    // (c) No @ts-ignore; @ts-expect-error only with a reason.
    rules: {
      "@typescript-eslint/ban-ts-comment": [
        "error",
        { "ts-ignore": true, "ts-nocheck": true, "ts-expect-error": "allow-with-description" },
      ],
    },
  },
  // Tests, evals and infra/ are tooling and read fixtures, eval cases and build output from disk,
  // so rule (b) covers the app code in src/ only.
  {
    files: ["src/**/*.{ts,tsx}"],
    ignores: ["src/server/**"],
    rules: { "no-restricted-imports": restrict(NO_FILE_ACCESS) },
  },
  {
    files: ["src/server/**/*.ts"],
    ignores: ["src/server/content/**"],
    rules: { "no-restricted-imports": restrict([...NO_FRAMEWORK, ...NO_FILE_ACCESS]) },
  },
  {
    files: ["src/server/content/**/*.ts"],
    rules: { "no-restricted-imports": restrict(NO_FRAMEWORK) },
  },
  // Override default ignores of eslint-config-next.
  globalIgnores([
    // Default ignores of eslint-config-next:
    ".next/**",
    "out/**",
    "build/**",
    "next-env.d.ts",
    // CDK output and the packaged Lambda (generated).
    "infra/cdk.out/**",
    "infra/.build/**",
    // The API workspace has its own ESLint config (api/eslint.config.mjs).
    "api/**",
  ]),
]);

export default eslintConfig;
