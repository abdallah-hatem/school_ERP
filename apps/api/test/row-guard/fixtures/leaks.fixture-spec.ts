import { clientForSchema } from '../../helpers/setup-db';

/*
 * A spec file that leaves a row behind on purpose. Not part of the e2e run (its name doesn't match
 * the e2e testRegex): row-guard.e2e-spec.ts runs it through jest-fixtures.json to prove the guard
 * fails it, then deletes the row.
 */
const db = clientForSchema('public');

afterAll(() => db.$disconnect());

it('creates a department and forgets it', async () => {
  await db.department.create({ data: { nameEn: 'row-guard-fixture leak', nameAr: 'row-guard-fixture leak' } });
});
