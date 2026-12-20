import { z } from 'zod';

// Zod probes `new Function` to decide whether to compile its parsers; the site's CSP has no eval
// (src/shared/security-headers.ts), so the probe is blocked and reported. Code that runs in the
// browser imports z from here, so the probe never runs.
z.config({ jitless: true });

export { z };
