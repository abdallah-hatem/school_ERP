import { SEED_ADMIN_ROLES } from '@school-erp/shared';
import type { DatabaseService } from '../../src/database/database.service';

/** The fixed signed-in user for e2e tests. Stored as a real `users` row so foreign keys hold. */
export const TEST_USER_EMAIL = 'e2e-test-user@example.test';

/** Adds the roles with these keys to a user (keeps the ones they hold). Test setup only. */
export async function giveRoles(
  db: DatabaseService,
  userId: string,
  roleKeys: readonly string[],
): Promise<void> {
  const roles = await db.role.findMany({
    where: { key: { in: [...roleKeys] } },
    select: { id: true },
  });
  if (roles.length !== roleKeys.length) throw new Error(`e2e: missing roles ${roleKeys.join()}`);
  await db.userRoleAssignment.createMany({
    data: roles.map((r) => ({ userId, roleId: r.id })),
    skipDuplicates: true,
  });
}

/**
 * The test user's row, active and holding the seeded admin's roles (System admin + HR manager, so
 * every key — P2). Made once per run by the e2e global setup (test/row-guard/global-setup.ts), so
 * it's part of the database every spec file starts from, not a row the first file leaves behind;
 * `createAppAsTestUser` calls it again in case a spec changed it.
 */
export async function ensureTestUser(db: DatabaseService, name = 'E2E Test User'): Promise<string> {
  const row = await db.user.upsert({
    where: { email: TEST_USER_EMAIL },
    create: { email: TEST_USER_EMAIL, name, passwordHash: 'not-a-real-hash' },
    update: { isActive: true },
    select: { id: true },
  });
  await giveRoles(db, row.id, SEED_ADMIN_ROLES);
  return row.id;
}
