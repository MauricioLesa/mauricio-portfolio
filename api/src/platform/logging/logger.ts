import type { LoggerService } from '@nestjs/common';
import type { LogLevel } from '../../config/config.js';
import { redact } from './redact.js';

const LEVEL_ORDER: Record<LogLevel, number> = { debug: 0, info: 1, warn: 2, error: 3 };

/** Nest's six LoggerService methods and the level each writes; Nest's extra two fold into ours. */
const NEST_METHOD_LEVEL = {
  debug: 'debug',
  verbose: 'debug',
  log: 'info',
  warn: 'warn',
  error: 'error',
  fatal: 'error',
} as const satisfies Record<string, LogLevel>;

/** Extra structured fields for one log line. */
export type LogFields = Record<string, unknown>;

/** Writes one complete line of output. */
export type LineWriter = (line: string) => void;

/** Structured JSON logger: one redacted line per entry; also receives Nest's own logs.
 * The six Nest methods exist because LoggerService requires them; each only picks the level. */
export class JsonLogger implements LoggerService {
  constructor(
    private readonly minimumLevel: LogLevel,
    private readonly writeLine: LineWriter = (line) => process.stdout.write(`${line}\n`),
  ) {}

  debug(message: unknown, ...context: unknown[]): void {
    this.write(NEST_METHOD_LEVEL.debug, message, context);
  }

  verbose(message: unknown, ...context: unknown[]): void {
    this.write(NEST_METHOD_LEVEL.verbose, message, context);
  }

  log(message: unknown, ...context: unknown[]): void {
    this.write(NEST_METHOD_LEVEL.log, message, context);
  }

  warn(message: unknown, ...context: unknown[]): void {
    this.write(NEST_METHOD_LEVEL.warn, message, context);
  }

  error(message: unknown, ...context: unknown[]): void {
    this.write(NEST_METHOD_LEVEL.error, message, context);
  }

  fatal(message: unknown, ...context: unknown[]): void {
    this.write(NEST_METHOD_LEVEL.fatal, message, context);
  }

  /** Our own code's entry point for a message with structured fields. */
  info(message: string, fields?: LogFields): void {
    this.write('info', message, fields ? [fields] : []);
  }

  private write(level: LogLevel, message: unknown, context: unknown[]): void {
    if (LEVEL_ORDER[level] < LEVEL_ORDER[this.minimumLevel]) return;
    const fields: LogFields = {};
    for (const item of context) {
      if (typeof item === 'string') fields.context = item;
      else if (item instanceof Error) fields.error = describeError(item);
      else if (item && typeof item === 'object') Object.assign(fields, item);
    }
    // time, level and msg come last, so no field can overwrite them.
    const entry: LogFields = { ...fields, ...describeMessage(message), time: new Date().toISOString(), level };
    let line: string;
    try {
      line = JSON.stringify(redact(entry));
    } catch {
      line = JSON.stringify({ time: entry.time, level, msg: 'log_entry_not_serializable' });
    }
    this.writeLine(line);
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
