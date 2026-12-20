/** The length of `byteCount` bytes as unpadded base64url: 4 characters per 3 bytes, rounded up. */
export function base64UrlLength(byteCount: number): number {
  return Math.ceil((byteCount * 4) / 3);
}

/** Encodes bytes as unpadded base64url, the form used in cookies and OAuth parameters. */
export function toBase64Url(bytes: Uint8Array): string {
  let binary = '';
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}
