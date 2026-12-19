import { DecryptCommand, EncryptCommand, type KMSClient } from '@aws-sdk/client-kms';
import type { Uuid } from '../../../../shared/domain/ids.js';
import type { SecretBox } from '../../../application/ports/secret-box.js';

/** The part of the KMS client the adapter uses. */
export type KmsSender = Pick<KMSClient, 'send'>;

/** The encryption context binds a ciphertext to one session: KMS refuses it for any other (FR-024). */
function encryptionContext(sessionId: Uuid): Record<string, string> {
  return { purpose: 'refresh-token', sessionId };
}

/** SecretBox over KMS with the API's key; ciphertexts are base64. */
export class KmsSecretBox implements SecretBox {
  constructor(
    private readonly keyId: string,
    private readonly kms: KmsSender,
  ) {}

  async encrypt(plaintext: string, sessionId: Uuid): Promise<string> {
    const result = await this.kms.send(
      new EncryptCommand({ KeyId: this.keyId, Plaintext: Buffer.from(plaintext, 'utf8'), EncryptionContext: encryptionContext(sessionId) }),
    );
    if (!result.CiphertextBlob) throw new Error('kms_empty_ciphertext');
    return Buffer.from(result.CiphertextBlob).toString('base64');
  }

  async decrypt(ciphertext: string, sessionId: Uuid): Promise<string> {
    const result = await this.kms.send(
      new DecryptCommand({ KeyId: this.keyId, CiphertextBlob: Buffer.from(ciphertext, 'base64'), EncryptionContext: encryptionContext(sessionId) }),
    );
    if (!result.Plaintext) throw new Error('kms_empty_plaintext');
    return Buffer.from(result.Plaintext).toString('utf8');
  }
}
