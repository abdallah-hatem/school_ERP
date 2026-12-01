import { z } from 'zod';

/*
 * Imported first by `src/instrumentation-client.ts`, before any module that builds a zod schema.
 *
 * zod probes whether it may compile its validators with `new Function` the first time an object
 * schema is built. Our Content-Security-Policy has no `'unsafe-eval'` (docs/ARCHITECTURE.md →
 * Security), so the probe fails — harmlessly, zod falls back — but the browser still reports a
 * `securitypolicyviolation` on every page. `jitless` skips the probe: the same validation, no eval,
 * no violation. It must be set before any schema module loads, hence its own module, imported first
 * (an import's module runs before the importing file's own code, in import order). zod keeps this
 * config on `globalThis`, so the shared package's schemas see it too.
 */
z.config({ jitless: true });
