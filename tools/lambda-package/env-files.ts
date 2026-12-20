/** A `.env` or `.env.*` file anywhere in a package path; no Lambda package may hold one. */
export const ENV_FILE_PATTERN = /(^|\/)\.env(\.|$)/;
