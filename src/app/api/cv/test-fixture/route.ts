import { connection } from 'next/server';
import { getConfig } from '@/server/config';
import { FAKE_CV_PDF } from '@/server/cv/fakePdf';
import { CV_CONTENT_DISPOSITION } from '@/server/cv/presign';
import { API_CACHE_CONTROL } from '@/shared/cache';

// T051: the fake-mode stand-in for the S3 object, so e2e tests can follow "Download CV" to a PDF.
// Anywhere else it is a plain 404.

export async function GET() {
  // Decide per request: with Cache Components a GET that reads no request data is prerendered at
  // build time, and a build with AWS_MODE=fake would then bake the fixture into every deploy.
  await connection();
  const headers = { 'Cache-Control': API_CACHE_CONTROL };
  if (getConfig().AWS_MODE !== 'fake') return new Response('Not found', { status: 404, headers });

  return new Response(FAKE_CV_PDF, {
    headers: { ...headers, 'Content-Type': 'application/pdf', 'Content-Disposition': CV_CONTENT_DISPOSITION },
  });
}
