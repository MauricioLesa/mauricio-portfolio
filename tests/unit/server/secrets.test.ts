import { describe, expect, it, vi } from 'vitest';
import { GetParameterCommand } from '@aws-sdk/client-ssm';
import { parseConfig } from '@/server/config';
import { createSecrets, FAKE_VISITOR_HASH_SECRET, readSecureParameter, type SsmClient } from '@/server/secrets';

const PARAM = '/portfolio/visitor-hash-secret';
const real = parseConfig({ AWS_MODE: 'real', VISITOR_HASH_SECRET_PARAM: PARAM });

/** A fake SSM client: answers each GetParameter call with the next reply. */
function fakeSsm(...replies: Array<string | Error | undefined>) {
  // Typed with the command so the test can read `mock.calls[0][0].input`.
  const send = vi.fn<(command: GetParameterCommand) => Promise<{ Parameter?: { Value?: string } }>>(async () => {
    const reply = replies.shift();
    if (reply instanceof Error) throw reply;
    return { Parameter: reply === undefined ? undefined : { Value: reply } };
  });
  return { send } as unknown as SsmClient & { send: typeof send };
}

describe('getVisitorHashSecret', () => {
  it('reads the named SecureString with decryption', async () => {
    const ssm = fakeSsm('s3cret-value');
    expect(await createSecrets(real, ssm).getVisitorHashSecret()).toBe('s3cret-value');
    expect(ssm.send).toHaveBeenCalledTimes(1);
    const command = ssm.send.mock.calls[0]![0];
    expect(command).toBeInstanceOf(GetParameterCommand);
    expect(command.input).toEqual({ Name: PARAM, WithDecryption: true });
  });

  it('calls SSM once per process, also for concurrent callers', async () => {
    const ssm = fakeSsm('s3cret-value');
    const secrets = createSecrets(real, ssm);
    const values = await Promise.all([secrets.getVisitorHashSecret(), secrets.getVisitorHashSecret()]);
    expect(values).toEqual(['s3cret-value', 's3cret-value']);
    expect(await secrets.getVisitorHashSecret()).toBe('s3cret-value');
    expect(ssm.send).toHaveBeenCalledTimes(1);
  });

  it('retries on the next call after a failed read, instead of caching the failure', async () => {
    const ssm = fakeSsm(new Error('ThrottlingException'), 's3cret-value');
    const secrets = createSecrets(real, ssm);
    await expect(secrets.getVisitorHashSecret()).rejects.toThrow('ThrottlingException');
    expect(await secrets.getVisitorHashSecret()).toBe('s3cret-value');
  });

  it('returns the fixed test value in fake mode without calling SSM', async () => {
    const ssm = fakeSsm();
    expect(await createSecrets(parseConfig({ AWS_MODE: 'fake' }), ssm).getVisitorHashSecret()).toBe(
      FAKE_VISITOR_HASH_SECRET,
    );
    expect(ssm.send).not.toHaveBeenCalled();
  });

  it('names the missing parameter setting in real mode', async () => {
    const secrets = createSecrets(parseConfig({ AWS_MODE: 'real' }), fakeSsm());
    await expect(secrets.getVisitorHashSecret()).rejects.toThrow('Set VISITOR_HASH_SECRET_PARAM');
  });
});

describe('readSecureParameter', () => {
  it('rejects a missing or empty parameter, naming it but not a value', async () => {
    await expect(readSecureParameter(PARAM, fakeSsm(undefined))).rejects.toThrow(`SSM parameter ${PARAM} is empty`);
    await expect(readSecureParameter(PARAM, fakeSsm(''))).rejects.toThrow(`SSM parameter ${PARAM} is empty`);
  });
});
