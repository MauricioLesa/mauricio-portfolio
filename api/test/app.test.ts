import 'reflect-metadata';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createApp } from '../src/create-app.js';

let app: NestExpressApplication;
let baseUrl: string;

beforeAll(async () => {
  process.env.COMMIT = 'abcdef1234567890';
  app = await createApp();
  await app.listen(0, '127.0.0.1');
  baseUrl = await app.getUrl();
});

afterAll(async () => {
  await app.close();
  delete process.env.COMMIT;
});

describe('mock API', () => {
  it('GET /api/health returns the status and the 7-character commit', async () => {
    const response = await fetch(`${baseUrl}/api/health`);
    expect(response.status).toBe(200);
    expect(await response.json()).toStrictEqual({ status: 'ok', commit: 'abcdef1' });
  });

  it('GET /api/v1/placeholder returns the fixed body', async () => {
    const response = await fetch(`${baseUrl}/api/v1/placeholder`);
    expect(response.status).toBe(200);
    expect(await response.json()).toStrictEqual({ message: 'placeholder' });
  });

  it('POST /api/mcp/placeholder returns the fixed body', async () => {
    const response = await fetch(`${baseUrl}/api/mcp/placeholder`, { method: 'POST' });
    expect(response.status).toBe(200);
    expect(await response.json()).toStrictEqual({ message: 'placeholder' });
  });

  it('an unknown route returns 404', async () => {
    const response = await fetch(`${baseUrl}/api/unknown`);
    expect(response.status).toBe(404);
  });
});
