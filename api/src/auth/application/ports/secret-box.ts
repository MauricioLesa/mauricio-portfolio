import type { Uuid } from '../../../shared/domain/ids.js';

/** Injection token for the SecretBox port. */
export const SECRET_BOX = Symbol('SecretBox');

/** Encrypts a refresh token bound to its session, so a ciphertext only opens for the same session (FR-024). */
export interface SecretBox {
  encrypt(plaintext: string, sessionId: Uuid): Promise<string>;
  decrypt(ciphertext: string, sessionId: Uuid): Promise<string>;
}
