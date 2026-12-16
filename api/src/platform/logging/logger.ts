import type { LoggerService } from '@nestjs/common';
import type { LogLevel } from '../../config/config.js';
import { redact } from './redact.js';

const LEVEL_ORDER: Record<LogLevel, number> = { debug: 0, info: 1, warn: 2, error: 3 };

/** Extra structured fields for one log line. */
export type LogFields = Record<string, unknown>;

/** Writes one complete line of output. */
export type LineWriter = (line: string) => void;

/** Structured JSON logger: one redacted line per entry; also receives Nest's own logs. */
export class JsonLogger implements LoggerService {
  constructor(
    private readonly minimumLevel: LogLevel,
    private readonly writeLine: LineWriter = (line) => process.stdout.write(`${line}\n`),
  ) {}

  debug(message: unknown, ...context: unknown[]): void {
    this.write('debug', message, context);
  }

  verbose(message: unknown, ...context: unknown[]): void {
    this.write('debug', message, context);
  }

  log(message: unknown, ...context: unknown[]): void {
    this.write('info', message, context);
  }

  info(message: string, fields?: LogFields): void {
    this.write('info', message, fields ? [fields] : []);
  }

  warn(message: unknown, ...context: unknown[]): void {
    this.write('warn', message, context);
  }

  error(message: unknown, ...context: unknown[]): void {
    this.write('error', message, context);
  }

  fatal(message: unknown, ...context: unknown[]): void {
    this.write('error', message, context);
  }

  private write(level: LogLevel, message: unknown, context: unknown[]): void {
    if (LEVEL_ORDER[level] < LEVEL_ORDER[this.minimumLevel]) return;
    const entry: LogFields = { time: new Date().toISOString(), level, ...describeMessage(message) };
    for (const item of context) {
      if (typeof item === 'string') entry.context = item;
      else if (item instanceof Error) entry.error = describeError(item);
      else if (item && typeof item === 'object') Object.assign(entry, item);
    }
    this.writeLine(JSON.stringify(redact(entry)));
  }
}

/** Turns whatever Nest or our code passes as the message into log fields. */
function describeMessage(message: unknown): LogFields {
  if (message instanceof Error) return { msg: message.name, error: describeError(message) };
  return { msg: typeof message === 'string' ? message : JSON.stringify(message) };
}

/** Error name, message and stack for the log only; never sent to clients. */
function describeError(error: Error): LogFields {
  return { name: error.name, message: error.message, stack: error.stack };
}
