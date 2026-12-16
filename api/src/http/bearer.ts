/** True when the request carries an `Authorization` header with the Bearer scheme and a token. */
export function hasBearerToken(authorization: string | undefined): boolean {
  return authorization !== undefined && /^Bearer\s+\S+/i.test(authorization);
}
