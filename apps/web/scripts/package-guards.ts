// package-lambda refuses a package that holds any of these: secrets, local drafts, tests, sources or agent files.

const ENV_FILE_PATTERN = /(^|\/)\.env(\.|$)/;
const FORBIDDEN_TOP_LEVEL_DIRS = ['drafts-later/', 'tests/', 'src/', '.claude/'];

/** Lists the package paths (relative, forward slashes) that must never be deployed. */
export function findForbiddenPackagePaths(packagePaths: string[]): string[] {
  return packagePaths.filter(
    (packagePath) =>
      ENV_FILE_PATTERN.test(packagePath) || FORBIDDEN_TOP_LEVEL_DIRS.some((dir) => packagePath.startsWith(dir)),
  );
}
