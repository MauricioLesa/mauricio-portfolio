import { globalIgnores } from "eslint/config";
import webConfig from "./apps/web/eslint.config.mjs";

// The repository-wide code (infra/, tools/ and the root configs) is linted with the site's rules; the site
// and the API lint their own folders (`npm run lint` runs the site and this; API CI runs the API).
const eslintConfig = [
  ...webConfig,
  // The Next.js rules look for the app here, not at the root.
  { settings: { next: { rootDir: "apps/web" } } },
  // CDK output and the packaged Lambda (generated).
  globalIgnores(["apps/**", "infra/cdk.out/**", "infra/.build/**"]),
];

export default eslintConfig;
