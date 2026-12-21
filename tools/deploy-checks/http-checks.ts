import { stdin, stdout } from 'node:process';

/** One row of a deployed check: what it expected, what it saw (status codes and short facts only), and whether that held. */
export interface CheckResult {
  name: string;
  expected: string;
  actual: string;
  ok: boolean;
}

/** The two hosts a deployed check talks to: the site's CloudFront URL and the API's function URL. */
export interface Targets {
  site: URL;
  origin: URL;
}

export type Fetcher = typeof fetch;

/** The header CloudFront adds to API requests (infra/lib/api-origin.ts, ORIGIN_SECRET_HEADER). */
export const ORIGIN_SECRET_HEADER = 'x-origin-secret';

const REQUEST_TIMEOUT_MS = 15_000;

/** Reads `--site` and `--origin`; both must be HTTPS, and a bare host is taken as `https://<host>`. */
export function parseTargets(argv: readonly string[]): Targets {
  const value = (flag: string): string => {
    const index = argv.indexOf(flag);
    const found = index >= 0 ? argv[index + 1] : undefined;
    if (!found || found.startsWith('--')) throw new Error(`Missing ${flag} <https URL>`);
    return found;
  };
  const https = (flag: string): URL => {
    const raw = value(flag);
    const url = new URL(raw.includes('://') ? raw : `https://${raw}`);
    if (url.protocol !== 'https:') throw new Error(`${flag} must be an https URL`);
    return new URL(url.origin);
  };
  const targets = { site: https('--site'), origin: https('--origin') };
  if (targets.site.host === targets.origin.host) throw new Error('--site and --origin must be different hosts');
  return targets;
}

/** Sends one request without following redirects, with a timeout. */
export function send(fetcher: Fetcher, base: URL, path: string, init: RequestInit = {}): Promise<Response> {
  return fetcher(new URL(path, base), { redirect: 'manual', signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS), ...init });
}

/** A row from a condition; `actual` must hold only status codes and short facts, never header values or bodies. */
export function row(name: string, expected: string, actual: string, ok: boolean): CheckResult {
  return { name, expected, actual, ok };
}

/** Runs the checks one after another; a check that throws becomes a failed row naming only the error's type. */
export async function runChecks(checks: ReadonlyArray<readonly [string, () => Promise<CheckResult | CheckResult[]>]>): Promise<CheckResult[]> {
  const results: CheckResult[] = [];
  for (const [name, check] of checks) {
    try {
      const outcome = await check();
      results.push(...(Array.isArray(outcome) ? outcome : [outcome]));
    } catch (error) {
      results.push(row(name, 'an answer', `error (${error instanceof Error ? error.name : 'unknown'})`, false));
    }
  }
  return results;
}

/** The results as a plain-text table, one row per check. */
export function formatTable(results: readonly CheckResult[]): string {
  const header = ['result', 'check', 'expected', 'actual'];
  const rows = results.map((result) => [result.ok ? 'ok' : 'FAIL', result.name, result.expected, result.actual]);
  const widths = header.map((title, column) => Math.max(title.length, ...rows.map((cells) => cells[column]!.length)));
  return [header, ...rows].map((cells) => cells.map((cell, column) => cell.padEnd(widths[column]!)).join('  ').trimEnd()).join('\n');
}

/** True when the response's JSON body is exactly `{ "error": <string> }` (FR-038). */
export async function hasErrorBody(response: Response): Promise<boolean> {
  try {
    const body: unknown = await response.json();
    return typeof body === 'object' && body !== null && Object.keys(body).join() === 'error' && typeof (body as { error: unknown }).error === 'string';
  } catch {
    return false;
  }
}

/** The `Set-Cookie` line for one cookie name, or undefined. */
export function setCookieFor(response: Response, name: string): string | undefined {
  return response.headers.getSetCookie().find((line) => line.startsWith(`${name}=`));
}

/** True when an X-Cache header says CloudFront served the response from its cache. */
export function servedFromCache(response: Response): boolean {
  return /^hit/i.test(response.headers.get('x-cache') ?? '');
}

/** Reads one line from the terminal without echoing it, for a value that must not reach the screen or shell history. */
export function readHidden(prompt: string): Promise<string> {
  return new Promise((resolve, reject) => {
    if (!stdin.isTTY) {
      reject(new Error('A hidden prompt needs an interactive terminal'));
      return;
    }
    stdout.write(prompt);
    let value = '';
    stdin.setRawMode(true);
    stdin.resume();
    stdin.setEncoding('utf8');
    const onData = (chunk: string): void => {
      for (const char of chunk) {
        if (char === '\r' || char === '\n') {
          finish();
          resolve(value);
          return;
        }
        if (char === '\u0003') {
          finish();
          reject(new Error('Cancelled'));
          return;
        }
        value = char === '\u007f' || char === '\b' ? value.slice(0, -1) : value + char;
      }
    };
    const finish = (): void => {
      stdin.off('data', onData);
      stdin.setRawMode(false);
      stdin.pause();
      stdout.write('\n');
    };
    stdin.on('data', onData);
  });
}

/** Prints the table and sets a failing exit code when any row failed. */
export function report(results: readonly CheckResult[]): void {
  console.log(formatTable(results));
  const failed = results.filter((result) => !result.ok).length;
  console.log(failed === 0 ? `\nAll ${results.length} checks ok.` : `\n${failed} of ${results.length} checks failed.`);
  if (failed > 0) process.exitCode = 1;
}
