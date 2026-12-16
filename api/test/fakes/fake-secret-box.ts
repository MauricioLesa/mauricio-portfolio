import type { Uuid } from '../../src/shared/domain/ids.js';
import type { SecretBox } from '../../src/auth/application/ports/secret-box.js';

/** Marks the plaintext with its session; a ciphertext from another session fails to open, like KMS with an encryption context. */
export class FakeSecretBox implements SecretBox {
  async encrypt(plaintext: string, sessionId: Uuid): Promise<string> {
    return `sealed(${sessionId}):${plaintext}`;
  }

  async decrypt(ciphertext: string, sessionId: Uuid): Promise<string> {
    const prefix = `sealed(${sessionId}):`;
    if (!ciphertext.startsWith(prefix)) throw new Error('wrong_context');
    return ciphertext.slice(prefix.length);
  }
}
