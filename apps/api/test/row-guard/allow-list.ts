import type { AllowEntry } from './guard';

/*
 * Tables an API e2e spec file may leave with a different row count than it found, because they can't
 * be cleaned up — each with its reason. Keep it short: a table that can be cleaned is cleaned by the
 * spec that wrote it (docs/CONVENTIONS.md → Where tests run → "Every API e2e spec file cleans up").
 *
 * An entry for a table that doesn't exist fails every spec file; an entry whose table no spec file
 * changed during a full run fails the run (global-teardown.ts) — no dead entries.
 */
export const ALLOW_LIST: readonly AllowEntry[] = [
  {
    table: 'audit_entries',
    reason:
      'Append-only by design (D8): a database trigger refuses DELETE and TRUNCATE, so no spec can remove the entries its writes record.',
  },
];
