// Throwaway probe for the Changed tests (fast) CI job — never merged.
describe('probe: fast job catches a failing new API test', () => {
  it('fails on purpose', () => {
    expect(1 + 1).toBe(3);
  });
});
