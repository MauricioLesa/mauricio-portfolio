import { defineConfig, globalIgnores } from 'eslint/config';
import tseslint from 'typescript-eslint';

// Import boundaries of the hexagonal layout (specs/002-admin-dashboard research R13). Written as bans
// of everything outside an allow-list: packages and node: modules, and relative paths that leave it.
// domain/ and application/ stay flat (only application/ports/ below them), so `../` always leaves the folder.
/** Paths that climb after descending (`a/../b`) or start with `./..` could slip past the patterns below. */
const NORMALIZED_PATHS_ONLY = {
  regex: '(^\\./\\.\\.)|(^|/)[^./][^/]*/(.*/)?\\.\\.(/|$)',
  message: 'Write relative imports without ./.. or a/../b.',
};

const NO_PACKAGES = { regex: '^[^.]', message: 'domain/ and application/ may not import packages or node: modules.' };

/** domain/ may import its own folder, its module's domain/ and shared/domain/ only. */
const DOMAIN_ALLOWED_ONLY = {
  regex: '^\\.\\./(?!(\\.\\./)*(shared/)?domain/)',
  message: 'domain/ may import only domain/ and shared/domain/.',
};

/** application/ may import its own folder, its module's domain/, shared/domain/ and shared ports. */
const APPLICATION_ALLOWED_ONLY = {
  regex: '^\\.\\./(?!(\\.\\./)?domain/|(\\.\\./)+shared/(domain|application/ports)/)',
  message: 'application/ may import only its domain/, its ports, shared/domain/ and shared/application/ports/.',
};

export default defineConfig([
  ...tseslint.configs.recommended,
  {
    rules: {
      '@typescript-eslint/ban-ts-comment': [
        'error',
        { 'ts-ignore': true, 'ts-nocheck': true, 'ts-expect-error': 'allow-with-description' },
      ],
    },
  },
  {
    files: ['src/**/domain/**/*.ts'],
    rules: { 'no-restricted-imports': ['error', { patterns: [NORMALIZED_PATHS_ONLY, NO_PACKAGES, DOMAIN_ALLOWED_ONLY] }] },
  },
  {
    files: ['src/**/application/**/*.ts'],
    rules: { 'no-restricted-imports': ['error', { patterns: [NORMALIZED_PATHS_ONLY, NO_PACKAGES, APPLICATION_ALLOWED_ONLY] }] },
  },
  globalIgnores(['dist/**']),
]);
