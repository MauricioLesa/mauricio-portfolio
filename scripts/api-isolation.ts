import { isAbsolute, relative } from 'node:path';

/** Where the API workspace lives, and npm's link to it, relative to the repository root. */
/** The API workspace, as a folder or as the workspace link npm puts in node_modules. */
export const API_PREFIXES = ['api/', 'node_modules/mauricio-portfolio-api/'];

/** Returns the paths (absolute, or relative to `root`) that are inside the API workspace. */
export function findApiPaths(paths: readonly string[], root: string): string[] {
  return paths.filter((path) => {
    const fromRoot = (isAbsolute(path) ? relative(root, path) : path).replaceAll('\\', '/');
    return API_PREFIXES.some((prefix) => fromRoot === prefix.slice(0, -1) || fromRoot.startsWith(prefix));
  });
}
