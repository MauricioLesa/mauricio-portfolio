import { BadRequestException, ForbiddenException, HttpException, type ArgumentsHost } from '@nestjs/common';
import { describe, expect, it } from 'vitest';
import { ErrorFilter, errorCodeFor } from '../../../src/platform/http/error.filter.js';
import { JsonLogger } from '../../../src/platform/logging/logger.js';

/** A minimal response that records what the filter writes. */
function fakeResponse() {
  const written = { status: 0, headers: {} as Record<string, string>, body: '' };
  const response = {
    headersSent: false,
    set statusCode(value: number) {
      written.status = value;
    },
    setHeader(name: string, value: string) {
      written.headers[name] = value;
    },
    end(body = '') {
      written.body = body;
    },
  };
  const host = { switchToHttp: () => ({ getResponse: () => response }) } as unknown as ArgumentsHost;
  return { host, written };
}

describe('errorCodeFor', () => {
  it.each([
    [new BadRequestException(), 400, 'bad_request'],
    [new ForbiddenException(), 403, 'forbidden'],
    [new BadRequestException({ error: 'invalid_body' }), 400, 'invalid_body'],
    [new BadRequestException({ error: 'Not A Code' }), 400, 'bad_request'],
    [new HttpException('teapot', 418), 418, 'request_failed'],
    [new HttpException({ error: 'custom_code' }, 503), 503, 'internal'],
    [new Error('db password is x'), 500, 'internal'],
  ])('%s → %s', (exception, status, code) => {
    expect(errorCodeFor(exception, status)).toBe(code);
  });
});

describe('ErrorFilter', () => {
  it('answers an unexpected error with 500 and only the code, and logs the detail', () => {
    const lines: string[] = [];
    const { host, written } = fakeResponse();
    new ErrorFilter(new JsonLogger('info', (line) => lines.push(line))).catch(new Error('connection to db-host failed'), host);
    expect(written.status).toBe(500);
    expect(JSON.parse(written.body)).toStrictEqual({ error: 'internal' });
    expect(written.body).not.toContain('db-host');
    expect(lines.join('\n')).toContain('connection to db-host failed');
  });

  it('answers a 4xx with its code and logs nothing', () => {
    const lines: string[] = [];
    const { host, written } = fakeResponse();
    new ErrorFilter(new JsonLogger('info', (line) => lines.push(line))).catch(new ForbiddenException('detail'), host);
    expect(written.status).toBe(403);
    expect(JSON.parse(written.body)).toStrictEqual({ error: 'forbidden' });
    expect(lines).toStrictEqual([]);
  });
});
