import { describe, expect, it } from 'vitest';
import { S3Client } from '@aws-sdk/client-s3';
import { parseConfig } from '@/server/config';
import { FAKE_CV_URL, presignCv } from '@/server/cv/presign';

// Presigning is local computation (no network), so a client with dummy credentials is enough.
const s3 = new S3Client({
  region: 'us-east-2',
  credentials: { accessKeyId: 'AKIDEXAMPLE', secretAccessKey: 'not-a-real-secret' },
});

describe('presignCv', () => {
  it('signs a 60-second GET for the CV object, downloaded as cv.pdf', async () => {
    const config = parseConfig({ AWS_MODE: 'real', CV_BUCKET_NAME: 'cv-bucket', CV_OBJECT_KEY: 'cv/cv.pdf' });
    const url = new URL(await presignCv(config, s3));
    expect(url.hostname).toBe('cv-bucket.s3.us-east-2.amazonaws.com');
    expect(url.pathname).toBe('/cv/cv.pdf');
    expect(url.searchParams.get('X-Amz-Expires')).toBe('60');
    expect(url.searchParams.get('response-content-disposition')).toBe('attachment; filename="cv.pdf"');
    expect(url.searchParams.get('X-Amz-Signature')).toMatch(/^[0-9a-f]{64}$/);
  });

  it('returns the test-fixture route in fake mode', async () => {
    expect(await presignCv(parseConfig({ AWS_MODE: 'fake' }), s3)).toBe(FAKE_CV_URL);
  });

  it('names a missing bucket or key in real mode', async () => {
    await expect(presignCv(parseConfig({ AWS_MODE: 'real', CV_OBJECT_KEY: 'cv/cv.pdf' }), s3)).rejects.toThrow(
      'Set CV_BUCKET_NAME',
    );
    await expect(presignCv(parseConfig({ AWS_MODE: 'real', CV_BUCKET_NAME: 'b' }), s3)).rejects.toThrow(
      'Set CV_OBJECT_KEY',
    );
  });
});
