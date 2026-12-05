import { clientForSchema } from '../../helpers/setup-db';

/*
 * The same as leaks.fixture-spec.ts, but it deletes its row in afterAll: the guard must let it pass
 * (the counts are taken after the last afterAll, so cleanup there counts).
 */
const db = clientForSchema('public');
let id = '';

afterAll(async () => {
  await db.department.delete({ where: { id } });
  await db.$disconnect();
});

it('creates a department and cleans it up afterwards', async () => {
  ({ id } = await db.department.create({ data: { nameEn: 'row-guard-fixture clean', nameAr: 'row-guard-fixture clean' } }));
});
