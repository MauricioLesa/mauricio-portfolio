import { appendFileSync } from 'node:fs';
import type { LineWriter } from '../../src/platform/logging/logger.js';

/** Keeps log lines in memory and, when `API_TEST_LOG_FILE` is set, also appends them there for API CI's leak search (T057). */
export function recordingLineWriter(lines: string[]): LineWriter {
  const logFile = process.env.API_TEST_LOG_FILE;
  return (line) => {
    lines.push(line);
    if (logFile) appendFileSync(logFile, `${line}\n`);
  };
}
