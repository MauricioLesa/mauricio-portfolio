import type { JsonLogger } from '../../../../platform/logging/logger.js';

/** The SDK's notice, logged each time a handler is built, that JSON response mode drops mid-call notifications. */
const JSON_MODE_NOTICE = "responseMode: 'json'";

/** The SDK's logger option, writing to our logger instead of the console. */
export interface SdkLogger {
  debug(...args: unknown[]): void;
  warn(...args: unknown[]): void;
}

/** Sends the SDK's log lines to our logger; the per-request JSON-mode notice goes to debug, every other warning stays a warning. */
export function sdkLoggerFor(logger: JsonLogger): SdkLogger {
  return {
    debug: (message: unknown) => logger.debug('mcp_sdk_debug', { detail: String(message) }),
    warn: (message: unknown) => {
      const detail = String(message);
      if (detail.startsWith(JSON_MODE_NOTICE)) logger.debug('mcp_sdk_notice', { detail });
      else logger.warn('mcp_sdk_warning', { detail });
    },
  };
}
