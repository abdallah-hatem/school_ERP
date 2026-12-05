import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { assertedActions } from '../../common/testing/audit-assertions';
import { appControllers, routeHandlers } from '../../common/testing/controller-scan';
import { auditDeclarationOf } from './decorators/audited.decorator';

/*
 * A5 (docs/CONVENTIONS.md → Audit log): an `@Audited('<action>')` handler must really call
 * `audit.record()` for its action. `AuditedInterceptor` refuses one that doesn't
 * (`AUDIT_NOT_RECORDED`) — but only when something calls it, so an endpoint no test calls would
 * first fail in production. This scan fails CI when an action an `@Audited` handler names (and every
 * alternative it names) is asserted as recorded by no API e2e spec (`test/*.e2e-spec.ts`): the action
 * string must sit in an `expect(…)` chain, an `…OrThrow` lookup, or a variable such a chain uses
 * (`common/testing/audit-assertions.ts`) — a mention elsewhere doesn't count. No allow-list: write
 * the test.
 */

const SRC = join(__dirname, '..', '..');
const E2E = join(SRC, '..', 'test');

/** `action → routes` for every action an `@Audited` handler names. */
function auditedActions(): Map<string, string[]> {
  const out = new Map<string, string[]>();
  for (const h of routeHandlers(appControllers(SRC))) {
    const d = auditDeclarationOf(h.handler);
    if (d.kind !== 'audited') continue;
    for (const action of [d.action, ...d.or]) out.set(action, [...(out.get(action) ?? []), h.route]);
  }
  return out;
}

/** The actions of `actions` that no spec of `specs` asserts were recorded. */
export function untestedActions(actions: Iterable<string>, specs: string[]): string[] {
  const all = new Set(actions);
  const asserted = new Set(specs.flatMap((text) => [...assertedActions(text, all)]));
  return [...all].filter((a) => !asserted.has(a)).sort();
}

describe('every @Audited action is exercised by an API e2e spec (A5)', () => {
  const actions = auditedActions();
  const specs = readdirSync(E2E)
    .filter((f) => f.endsWith('.e2e-spec.ts'))
    .map((f) => readFileSync(join(E2E, f), 'utf8'));

  it('finds the audited actions and the e2e specs', () => {
    expect(actions.size).toBeGreaterThan(50);
    expect(specs.length).toBeGreaterThan(20);
  });

  it('no audited action is missing from every e2e spec', () => {
    const missing = untestedActions(actions.keys(), specs).map((a) => `${a} — ${actions.get(a)!.join(', ')}`);
    expect(missing).toEqual([]);
  });

  it('the scan itself: an asserted action counts; a mention, a request or an unchecked lookup does not', () => {
    const specsText = [
      "expect(entry.action).toBe('a.asserted');",
      "expect(await entries(id, 'a.counted')).toHaveLength(1);",
      "await db.auditEntry.findFirstOrThrow({ where: { action: 'a.or_throw' } });",
      "const [made] = await entries('a.destructured');\nexpect(made).toMatchObject({ actorId });",
      "const expected = ['a.listed'];\nexpect(actions).toEqual(expected);",
      // Not checks:
      "const unused = 'a.unused';",
      "await entries('a.unchecked');",
      "await http(app).post('/x').send({ note: 'a.in_body' });",
      '// a.commented is checked elsewhere',
      "expect(entry.action).toBe('a.longer_key');",
    ];
    const all = ['a.asserted', 'a.counted', 'a.or_throw', 'a.destructured', 'a.listed', 'a.unused', 'a.unchecked', 'a.in_body', 'a.commented', 'a.longer'];
    expect(untestedActions(all, specsText)).toEqual(['a.commented', 'a.in_body', 'a.longer', 'a.unchecked', 'a.unused']);
  });
});
