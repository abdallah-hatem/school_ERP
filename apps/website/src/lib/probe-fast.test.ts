// Throwaway probe for the Changed tests (fast) CI job — never merged.
import { describe, expect, it } from 'vitest';

describe('probe: fast job catches a failing new website test', () => {
  it('fails on purpose', () => {
    expect(1 + 1).toBe(3);
  });
});
