import { DecryptCommand, EncryptCommand } from '@aws-sdk/client-kms';
import { describe, expect, it } from 'vitest';
import { type KmsSender, KmsSecretBox } from '../../../../src/auth/adapters/outbound/kms/kms-secret-box.js';
import type { Uuid } from '../../../../src/shared/domain/ids.js';

const SESSION_A = '00000000-0000-4000-8000-00000000000a' as Uuid;
const SESSION_B = '00000000-0000-4000-8000-00000000000b' as Uuid;

/** A KMS stand-in that, like KMS, opens a ciphertext only with the same key and encryption context. */
function fakeKms() {
  const sealed = new Map<string, { plaintext: Uint8Array; keyId: string; context: string }>();
  const commands: Array<EncryptCommand | DecryptCommand> = [];
  const kms = {
    async send(command: EncryptCommand | DecryptCommand) {
      commands.push(command);
      const context = JSON.stringify(command.input.EncryptionContext);
      if (command instanceof EncryptCommand) {
        const blob = new TextEncoder().encode(`blob-${sealed.size}`);
        sealed.set(Buffer.from(blob).toString('base64'), { plaintext: command.input.Plaintext!, keyId: command.input.KeyId!, context });
        return { CiphertextBlob: blob };
      }
      const entry = sealed.get(Buffer.from(command.input.CiphertextBlob!).toString('base64'));
      if (!entry || entry.context !== context || entry.keyId !== command.input.KeyId) throw new Error('InvalidCiphertextException');
      return { Plaintext: entry.plaintext };
    },
  } as unknown as KmsSender;
  return { kms, commands };
}

describe('KmsSecretBox', () => {
  it('round-trips a refresh token for the same session, with the purpose and session in the context', async () => {
    const { kms, commands } = fakeKms();
    const box = new KmsSecretBox('alias/portfolio-api', kms);
    const ciphertext = await box.encrypt('refresh-1', SESSION_A);
    expect(ciphertext).not.toContain('refresh-1');
    expect(await box.decrypt(ciphertext, SESSION_A)).toBe('refresh-1');
    expect(commands[0]!.input.EncryptionContext).toStrictEqual({ purpose: 'refresh-token', sessionId: SESSION_A });
  });

  it('cannot open one session ciphertext for another session', async () => {
    const box = new KmsSecretBox('alias/portfolio-api', fakeKms().kms);
    const ciphertext = await box.encrypt('refresh-1', SESSION_A);
    await expect(box.decrypt(ciphertext, SESSION_B)).rejects.toThrow();
  });
});
