// package-lambda refuses a package that holds any of these: secrets, local drafts, tests, sources, the API or agent files.

import { ENV_FILE_PATTERN } from '../../../tools/lambda-package/env-files';

// The API workspace, as a folder or as the link npm puts in node_modules, and the site's own link.
const FORBIDDEN_TOP_LEVEL_DIRS = [
  'drafts-later/',
  'tests/',
  'src/',
  '.claude/',
  'apps/api/',
  'node_modules/mauricio-portfolio-api/',
  'node_modules/mauricio-portfolio-web/',
];

/** Lists the package paths (relative, forward slashes) that must never be deployed. */
export function findForbiddenPackagePaths(packagePaths: string[]): string[] {
  return packagePaths.filter(
    (packagePath) =>
      ENV_FILE_PATTERN.test(packagePath) || FORBIDDEN_TOP_LEVEL_DIRS.some((dir) => packagePath.startsWith(dir)),
  );
}
