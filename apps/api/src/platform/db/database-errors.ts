/** SQLSTATE codes the API acts on, and how to read one from a driver error. */

/** Serialization conflict: DSQL's optimistic concurrency failed the transaction at commit; it may be retried. */
export const SERIALIZATION_FAILURE = '40001';

/** Duplicate object: the role, table or index being created already exists. */
export const DUPLICATE_OBJECT = '42710';

/** The SQLSTATE code of a driver error, also when Drizzle wrapped it. */
export function errorCode(error: unknown): string | undefined {
  for (let current = error; current instanceof Error || (typeof current === 'object' && current !== null); ) {
    const code = (current as { code?: unknown }).code;
    if (typeof code === 'string') return code;
    current = (current as { cause?: unknown }).cause;
    if (current === undefined) break;
  }
  return undefined;
}
