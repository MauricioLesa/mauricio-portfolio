// package-lambda refuses a package that holds any of these: secrets, local drafts, tests, sources, the API or agent files.

/** A `.env` or `.env.*` file anywhere in a package path. */
export const ENV_FILE_PATTERN = /(^|\/)\.env(\.|$)/;
// The API workspace, as a folder or as the workspace link npm puts in node_modules.
const FORBIDDEN_TOP_LEVEL_DIRS = ['drafts-later/', 'tests/', 'src/', 'api/', 'node_modules/mauricio-portfolio-api/', '.claude/'];

/** Lists the package paths (relative, forward slashes) that must never be deployed. */
export function findForbiddenPackagePaths(packagePaths: string[]): string[] {
  return packagePaths.filter(
    (packagePath) =>
      ENV_FILE_PATTERN.test(packagePath) || FORBIDDEN_TOP_LEVEL_DIRS.some((dir) => packagePath.startsWith(dir)),
  );
}
