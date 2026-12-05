import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { appControllers, routeHandlers } from '../../common/testing/controller-scan';
import { auditDeclarationOf } from './decorators/audited.decorator';

/*
 * A5 (docs/CONVENTIONS.md → Audit log): an `@Audited('<action>')` handler must really call
 * `audit.record()` for its action. `AuditedInterceptor` refuses one that doesn't
 * (`AUDIT_NOT_RECORDED`) — but only when something calls it, so an endpoint no test calls would
 * first fail in production. This scan fails CI when an action an `@Audited` handler names (and every
 * alternative it names) appears in no API e2e spec (`test/*.e2e-spec.ts`) as a quoted string — the
 * spec that calls the endpoint and checks its entry. No allow-list: write the test.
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

/** The actions of `actions` that no text of `specs` quotes. */
export function untestedActions(actions: Iterable<string>, specs: string[]): string[] {
  const text = specs.join('\n');
  return [...actions].filter((a) => !["'", '"', '`'].some((q) => text.includes(`${q}${a}${q}`))).sort();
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

  it('the scan itself: a quoted action counts, a longer key or an unquoted mention does not', () => {
    const specsText = [
      "expect(entry.action).toBe('hr.employee.update');",
      'const a = "core.role.create";',
      "await entries('hr.contract.end_early');",
      '// hr.contract.cancel is checked elsewhere',
    ];
    expect(
      untestedActions(['hr.employee.update', 'core.role.create', 'hr.contract.end', 'hr.contract.cancel'], specsText),
    ).toEqual(['hr.contract.cancel', 'hr.contract.end']);
  });
});
