import { type ArgumentsHost, Catch, type ExceptionFilter, HttpException, HttpStatus } from '@nestjs/common';
import type { ServerResponse } from 'node:http';
import type { JsonLogger } from '../logging/logger.js';

const CODE_BY_STATUS: Partial<Record<number, string>> = {
  [HttpStatus.BAD_REQUEST]: 'bad_request',
  [HttpStatus.UNAUTHORIZED]: 'unauthorized',
  [HttpStatus.FORBIDDEN]: 'forbidden',
  [HttpStatus.NOT_FOUND]: 'not_found',
  [HttpStatus.METHOD_NOT_ALLOWED]: 'method_not_allowed',
  [HttpStatus.PAYLOAD_TOO_LARGE]: 'payload_too_large',
  [HttpStatus.UNSUPPORTED_MEDIA_TYPE]: 'unsupported_media_type',
  [HttpStatus.TOO_MANY_REQUESTS]: 'too_many_requests',
};

const OWN_CODE_PATTERN = /^[a-z][a-z_]{0,39}$/;

/** Error body every failed request gets: a short code and nothing else. */
export interface ErrorBody {
  error: string;
}

/** Picks the short code for a failed request; a code set by our own code wins for 4xx statuses. */
export function errorCodeFor(exception: unknown, status: number): string {
  if (status >= 500) return 'internal';
  const response = exception instanceof HttpException ? exception.getResponse() : undefined;
  const ownCode = typeof response === 'object' && response !== null ? (response as { error?: unknown }).error : undefined;
  if (typeof ownCode === 'string' && OWN_CODE_PATTERN.test(ownCode)) return ownCode;
  return CODE_BY_STATUS[status] ?? 'request_failed';
}

/** Answers every error with `{ "error": code }`; server errors are logged, never described to the client. */
@Catch()
export class ErrorFilter implements ExceptionFilter {
  constructor(private readonly logger: JsonLogger) {}

  catch(exception: unknown, host: ArgumentsHost): void {
    const response = host.switchToHttp().getResponse<ServerResponse>();
    const status = exception instanceof HttpException ? exception.getStatus() : HttpStatus.INTERNAL_SERVER_ERROR;
    if (status >= 500) this.logger.error('unhandled_error', exception instanceof Error ? exception : { exception: String(exception) });
    if (response.headersSent) {
      response.end();
      return;
    }
    const body: ErrorBody = { error: errorCodeFor(exception, status) };
    response.statusCode = status;
    response.setHeader('Content-Type', 'application/json; charset=utf-8');
    response.end(JSON.stringify(body));
  }
}
