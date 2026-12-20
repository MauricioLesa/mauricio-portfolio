import { globalIgnores } from "eslint/config";
import webConfig from "./apps/web/eslint.config.mjs";

// The repository-wide code (infra/ and the root configs) is linted with the site's rules; the site
// lints apps/web itself (`npm run lint` runs both).
const eslintConfig = [
  ...webConfig,
  // The Next.js rules look for the app here, not at the root.
  { settings: { next: { rootDir: "apps/web" } } },
  // CDK output and the packaged Lambda (generated).
  globalIgnores(["apps/**", "infra/cdk.out/**", "infra/.build/**"]),
];

export default eslintConfig;
