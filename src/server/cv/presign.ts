import 'server-only';
import { GetObjectCommand, S3Client } from '@aws-sdk/client-s3';
import { getSignedUrl } from '@aws-sdk/s3-request-presigner';
import { getConfig, requireConfig, type Config } from '../config';

// T051: the S3 link the grant route redirects to. It lives 60 s, just long enough for the
// browser to follow the redirect; the 5-minute lifetime belongs to the grant, which is checked
// on every use.

/** Where the fake-mode download points: a route that serves a test PDF only when AWS_MODE=fake. */
export const FAKE_CV_URL = '/api/cv/test-fixture';
export const PRESIGNED_URL_TTL_S = 60;
export const CV_CONTENT_DISPOSITION = 'attachment; filename="cv.pdf"';

let s3: S3Client | undefined;

/** One client per process. Moves into getDeps() when T018 (epic us3-assistant-full) lands. */
function getS3Client(): S3Client {
  s3 ??= new S3Client({});
  return s3;
}

export async function presignCv(config: Config = getConfig(), client?: S3Client): Promise<string> {
  if (config.AWS_MODE === 'fake') return FAKE_CV_URL;
  const command = new GetObjectCommand({
    Bucket: requireConfig(config, 'CV_BUCKET_NAME'),
    Key: requireConfig(config, 'CV_OBJECT_KEY'),
    ResponseContentDisposition: CV_CONTENT_DISPOSITION,
  });
  return getSignedUrl(client ?? getS3Client(), command, { expiresIn: PRESIGNED_URL_TTL_S });
}
