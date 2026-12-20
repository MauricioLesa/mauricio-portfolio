/** The site page Cognito's logout and a failed sign-in return to. */
export const SIGNED_OUT_PATH = '/admin/signed-out';

/** Where a signed-in user lands when no valid return path was given. */
export const DEFAULT_RETURN_TO = '/admin';

/** The longest return path accepted. */
export const MAX_RETURN_TO_LENGTH = 512;
const ADMIN_PATH = /^\/admin(?:[/?#]|$)/;
const UNSAFE_CHARACTERS = /[\\\s\u0000-\u001f\u007f]/;
/** A `.` or `..` segment, plain or percent-encoded, which the browser would resolve out of `/admin`. */
const DOT_SEGMENT = /\/(?:\.|%2e){1,2}(?:[/?#]|$)/i;

/** Keeps a return path only if it is a relative path inside `/admin`; anything else becomes `/admin` (SR-19). */
export function safeReturnTo(value: unknown): string {
  if (typeof value !== 'string' || value.length > MAX_RETURN_TO_LENGTH) return DEFAULT_RETURN_TO;
  if (!ADMIN_PATH.test(value) || UNSAFE_CHARACTERS.test(value) || DOT_SEGMENT.test(value)) return DEFAULT_RETURN_TO;
  return value;
}
