import type { Prisma } from '@prisma/client';
import type { DatabaseService } from '../../src/database/database.service';
import { clientForSchema, e2eDatabaseUrl } from './setup-db';

/*
 * What the app writes on its own as a by-product of a spec's requests — outbox events and their
 * deliveries, notifications (with their items and deliveries), scheduled-job runs, sign-in attempt
 * counters — plus the school settings and numbering counters a spec changes. A spec can't list
 * these rows by id (it never made them itself), so `cleanUpSideEffects()` notes what exists before
 * the file runs and, after its last afterAll, deletes every row added since and puts settings and
 * counters back as they were. The row guard (test/row-guard) checks the result.
 *
 * Call it once at the top level of the spec file, outside its describe blocks: its beforeAll then
 * runs before the file's own, and its afterAll after the file's own (and after the app is closed, so
 * nothing the app still sends after the spec's cleanup is missed). It uses a client of its own.
 */

interface Mark {
  outboxSeq: bigint;
  outboxDeliveryIds: string[];
  notificationIds: string[];
  notificationItemIds: string[];
  notificationDeliveryIds: string[];
  jobRunIds: string[];
  loginEmails: string[];
  settings: { key: string; value: Prisma.JsonValue; updatedById: string | null }[];
  counters: { name: string; value: number }[];
}

const ids = (rows: { id: string }[]) => rows.map((r) => r.id);

async function mark(db: DatabaseService): Promise<Mark> {
  const last = await db.outboxEvent.findFirst({ orderBy: { seq: 'desc' }, select: { seq: true } });
  return {
    outboxSeq: last?.seq ?? BigInt(0),
    outboxDeliveryIds: ids(await db.outboxDelivery.findMany({ select: { id: true } })),
    notificationIds: ids(await db.notification.findMany({ select: { id: true } })),
    notificationItemIds: ids(await db.notificationItem.findMany({ select: { id: true } })),
    notificationDeliveryIds: ids(await db.notificationDelivery.findMany({ select: { id: true } })),
    jobRunIds: ids(await db.jobRun.findMany({ select: { id: true } })),
    loginEmails: (await db.loginAttempt.findMany({ select: { email: true } })).map((r) => r.email),
    settings: await db.schoolSetting.findMany({ select: { key: true, value: true, updatedById: true } }),
    counters: await db.counter.findMany({ select: { name: true, value: true } }),
  };
}

async function undo(db: DatabaseService, before: Mark): Promise<void> {
  // Deliveries and items go with their event / notification (ON DELETE CASCADE).
  await db.outboxEvent.deleteMany({ where: { seq: { gt: before.outboxSeq } } });
  await db.outboxDelivery.deleteMany({ where: { id: { notIn: before.outboxDeliveryIds } } });
  await db.notification.deleteMany({ where: { id: { notIn: before.notificationIds } } });
  await db.notificationItem.deleteMany({ where: { id: { notIn: before.notificationItemIds } } });
  await db.notificationDelivery.deleteMany({ where: { id: { notIn: before.notificationDeliveryIds } } });
  await db.jobRun.deleteMany({ where: { id: { notIn: before.jobRunIds } } });
  await db.loginAttempt.deleteMany({ where: { email: { notIn: before.loginEmails } } });

  await db.schoolSetting.deleteMany({ where: { key: { notIn: before.settings.map((s) => s.key) } } });
  const users = new Set(
    ids(
      await db.user.findMany({
        where: { id: { in: before.settings.flatMap((s) => (s.updatedById ? [s.updatedById] : [])) } },
        select: { id: true },
      }),
    ),
  );
  for (const s of before.settings) {
    const updatedById = s.updatedById && users.has(s.updatedById) ? s.updatedById : null;
    await db.schoolSetting.upsert({
      where: { key: s.key },
      create: { key: s.key, value: s.value as Prisma.InputJsonValue, updatedById },
      update: { value: s.value as Prisma.InputJsonValue, updatedById },
    });
  }

  await db.counter.deleteMany({ where: { name: { notIn: before.counters.map((c) => c.name) } } });
  for (const c of before.counters) {
    await db.counter.upsert({ where: { name: c.name }, create: c, update: { value: c.value } });
  }
}

/** Registers the beforeAll / afterAll pair described above. Call at the spec file's top level. */
export function cleanUpSideEffects(): void {
  let db: DatabaseService;
  let before: Mark;
  beforeAll(async () => {
    db = clientForSchema(new URL(e2eDatabaseUrl()).searchParams.get('schema') ?? 'public');
    before = await mark(db);
  });
  afterAll(async () => {
    try {
      await undo(db, before);
    } finally {
      await db.$disconnect();
    }
  });
}
