import { Controller, Get, INestApplication, Module, Param, Post } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Test } from '@nestjs/testing';
import { AUTH_COOKIES, ErrorCode, SEED_ADMIN_ROLES } from '@school-erp/shared';
import { randomBytes, randomUUID } from 'node:crypto';
import type { Request } from 'express';
import { AppModule } from '../src/app.module';
import { configureApp } from '../src/app.setup';
import { ServiceKey } from '../src/common/decorators/service-key.decorator';
import { hashPassword } from '../src/common/utils/password.util';
import { AuditService } from '../src/core/audit';
import { Audited } from '../src/core/audit/decorators/audited.decorator';
import { SERVICE_KEY_PEER } from '../src/core/auth';
import { DatabaseService } from '../src/database/database.service';
import { http, unique } from './helpers';
import { giveRoles } from './helpers/as-test-user';
import { withWebsiteServiceKeys } from './helpers/setup-service-key';

/*
 * Service-key authentication (recruitment plan T8; scenarios 32–34, edge cases E44–E48). The real
 * `/internal/website/v1/` endpoints come with T9, so this file brings its own test-only routes
 * under that prefix: a read, and a write that records an audit entry the way T9's submission will.
 *
 * Every app here boots with real guards — no signed-in test user — and with its keys from env, the
 * way a deployment gets them: "redeploying with a new key" is booting a new app. Supertest calls
 * over loopback (a private address); a public peer is stood in through `SERVICE_KEY_PEER`, which
 * reads the `x-e2e-peer` header here (the real one reads only the TCP socket).
 */

const K1 = randomBytes(48).toString('base64');
const K2 = randomBytes(48).toString('base64');
const PASSWORD = 'correct-horse-battery-staple';
const PEER_HEADER = 'x-e2e-peer';
const INTERNAL = '/internal/website/v1/e2e';

@Controller('internal/website/v1/e2e')
class WebsiteTestController {
  constructor(private readonly audit: AuditService) {}

  @Get('ping')
  @ServiceKey('website')
  ping(): { pong: true } {
    return { pong: true };
  }

  /** Stands in for T9's submission: a write made with the key, audited. */
  @Post('records/:id')
  @ServiceKey('website')
  @Audited('core.stage.update')
  async write(@Param('id') id: string): Promise<{ id: string }> {
    await this.audit.record({
      action: 'core.stage.update',
      entity: { type: 'stage', id, label: 'E2E service-key record' },
      changes: [{ field: 'nameEn', before: 'Before', after: 'After' }],
    });
    return { id };
  }
}

/** Misplaced on purpose (the scan fails CI on such a route): the key must not open it. */
@Controller('e2e-misplaced')
class MisplacedTestController {
  @Get()
  @ServiceKey('website')
  open(): { open: true } {
    return { open: true };
  }
}

@Module({ controllers: [WebsiteTestController, MisplacedTestController] })
class ServiceKeyTestModule {}

/** Boots the app with these service keys (unset = undefined), as a deployment with that env would. */
function boot(keys: { current?: string; next?: string }): Promise<INestApplication> {
  return withWebsiteServiceKeys(keys, async () => {
    const moduleRef = await Test.createTestingModule({ imports: [AppModule, ServiceKeyTestModule] })
      .overrideProvider(SERVICE_KEY_PEER)
      .useValue((req: Request) => {
        const stood = req.headers[PEER_HEADER];
        return typeof stood === 'string' ? stood : req.socket?.remoteAddress;
      })
      .compile();
    const app = moduleRef.createNestApplication();
    configureApp(app);
    await app.listen(app.get(ConfigService).getOrThrow<number>('port'));
    return app;
  });
}

const withKey = (key: string) => ({ Authorization: `Service ${key}` });

/** The parts of an error body that say why (time and path aside). */
const why = (body: Record<string, unknown>) => ({
  success: body.success,
  statusCode: body.statusCode,
  error: body.error,
  message: body.message,
});

describe('service-key authentication (e2e)', () => {
  let app: INestApplication;
  let db: DatabaseService;
  const userIds: string[] = [];

  /** A real user with every starting admin role, signed in through POST /auth/login. */
  async function signedInCookie(): Promise<string> {
    const email = `${unique('svc-key')}@school.test`.toLowerCase();
    const user = await db.user.create({
      data: { email, name: 'Service Key Admin', passwordHash: await hashPassword(PASSWORD, 4) },
    });
    userIds.push(user.id);
    await giveRoles(db, user.id, SEED_ADMIN_ROLES);
    const res = await http(app).post('/auth/login').send({ email, password: PASSWORD }).expect(200);
    const raw = res.headers['set-cookie'] as unknown as string[] | string;
    const list = Array.isArray(raw) ? raw : [raw];
    return list
      .map((c) => c.split(';')[0] ?? '')
      .filter((pair) => pair.startsWith(`${AUTH_COOKIES.access}=`))
      .join('; ');
  }

  beforeAll(async () => {
    app = await boot({ current: K1 });
    db = app.get(DatabaseService);
  });

  afterAll(async () => {
    const emails = (
      await db.user.findMany({ where: { id: { in: userIds } }, select: { email: true } })
    ).map((u) => u.email);
    await db.loginAttempt.deleteMany({ where: { email: { in: emails } } });
    await db.user.deleteMany({ where: { id: { in: userIds } } }); // tokens cascade
    await app.close();
  });

  describe('service_key_missing_wrong_or_misplaced_is_refused (scenario 32)', () => {
    it('(g) from inside, a private address, with K1 → 200', async () => {
      const res = await http(app).get(`${INTERNAL}/ping`).set(withKey(K1)).expect(200);
      expect(res.body).toMatchObject({ success: true, data: { pong: true } });
    });

    it('(a) no Authorization → 401 SERVICE_KEY_INVALID', async () => {
      const res = await http(app).get(`${INTERNAL}/ping`).expect(401);
      expect(res.body).toMatchObject({ success: false, error: ErrorCode.SERVICE_KEY_INVALID });
    });

    it('(b) a wrong key → 401 SERVICE_KEY_INVALID', async () => {
      const res = await http(app).get(`${INTERNAL}/ping`).set(withKey('wrong-key')).expect(401);
      expect(res.body).toMatchObject({ error: ErrorCode.SERVICE_KEY_INVALID });
    });

    it('(c) a signed-in ERP user’s cookie alone → 401 SERVICE_KEY_INVALID (E47)', async () => {
      const cookie = await signedInCookie();
      // The cookie is a working session elsewhere…
      await http(app).get('/auth/me').set('Cookie', cookie).expect(200);
      // …and means nothing on an internal route, read or write.
      const read = await http(app).get(`${INTERNAL}/ping`).set('Cookie', cookie).expect(401);
      expect(read.body).toMatchObject({ error: ErrorCode.SERVICE_KEY_INVALID });
      const write = await http(app)
        .post(`${INTERNAL}/records/${randomUUID()}`)
        .set('Cookie', cookie)
        .expect(401);
      expect(write.body).toMatchObject({ error: ErrorCode.SERVICE_KEY_INVALID });
    });

    it('(d) the key on /hr/employees → 401 SERVICE_KEY_INVALID, even beside a valid session (E47)', async () => {
      const res = await http(app).get('/hr/employees').set(withKey(K1)).expect(401);
      expect(res.body).toMatchObject({ error: ErrorCode.SERVICE_KEY_INVALID });
      const cookie = await signedInCookie();
      await http(app).get('/hr/employees').set('Cookie', cookie).expect(200);
      const both = await http(app)
        .get('/hr/employees')
        .set('Cookie', cookie)
        .set(withKey(K1))
        .expect(401);
      expect(both.body).toMatchObject({ error: ErrorCode.SERVICE_KEY_INVALID });
    });

    it('the key used outside /internal/website/v1/ — a misplaced @ServiceKey route — → 401', async () => {
      const res = await http(app).get('/e2e-misplaced').set(withKey(K1)).expect(401);
      expect(res.body).toMatchObject({ error: ErrorCode.SERVICE_KEY_INVALID });
    });

    it('(f) K1 from inside but carrying CF-Connecting-IP → 401; X-Forwarded-For from Traefik → 401 (E45)', async () => {
      for (const [header, value] of [
        ['CF-Connecting-IP', '41.234.12.9'],
        ['X-Forwarded-For', '41.234.12.9'],
        ['X-Real-Ip', '41.234.12.9'],
        ['Forwarded', 'for=41.234.12.9'],
      ]) {
        const res = await http(app).get(`${INTERNAL}/ping`).set(withKey(K1)).set(header, value);
        expect([header, res.status, res.body.error]).toEqual([
          header,
          401,
          ErrorCode.SERVICE_KEY_INVALID,
        ]);
      }
    });

    it('a request from a non-private address with K1 → 401 (E45)', async () => {
      for (const peer of ['41.234.12.9', '::ffff:41.234.12.9', '2001:db8::7']) {
        const res = await http(app).get(`${INTERNAL}/ping`).set(withKey(K1)).set(PEER_HEADER, peer);
        expect([peer, res.status, res.body.error]).toEqual([peer, 401, ErrorCode.SERVICE_KEY_INVALID]);
      }
      // The same call from a Docker address passes: only the peer differed.
      await http(app).get(`${INTERNAL}/ping`).set(withKey(K1)).set(PEER_HEADER, '172.18.0.9').expect(200);
    });

    it('one body for every cause — nothing tells a caller which check failed', async () => {
      const causes = await Promise.all([
        http(app).get(`${INTERNAL}/ping`),
        http(app).get(`${INTERNAL}/ping`).set(withKey('wrong-key')),
        http(app).get(`${INTERNAL}/ping`).set(withKey(K1)).set('X-Forwarded-For', '41.234.12.9'),
        http(app).get(`${INTERNAL}/ping`).set(withKey(K1)).set(PEER_HEADER, '41.234.12.9'),
      ]);
      const bodies = causes.map((r) => why(r.body as Record<string, unknown>));
      expect(new Set(bodies.map((b) => JSON.stringify(b))).size).toBe(1);
      expect(bodies[0]).toMatchObject({ statusCode: 401, error: ErrorCode.SERVICE_KEY_INVALID });
    });

    it('(h) WEBSITE_SERVICE_KEY unset → every /internal/* route answers 404, like a route that doesn’t exist (E44)', async () => {
      const none = await boot({});
      try {
        const ping = await http(none).get(`${INTERNAL}/ping`).set(withKey(K1)).expect(404);
        const write = await http(none).post(`${INTERNAL}/records/${randomUUID()}`).set(withKey(K1)).expect(404);
        const unknown = await http(none).get(`${INTERNAL}/nothing-here`).set(withKey(K1)).expect(404);
        expect(why(ping.body)).toEqual(why(unknown.body));
        expect(why(write.body)).toMatchObject({ error: unknown.body.error });
        // The rest of the API is unaffected.
        await http(none).get('/health').expect(200);
      } finally {
        await none.close();
      }
    });

    it('(h) a 16-byte key → the API refuses to start', async () => {
      await expect(boot({ current: randomBytes(8).toString('hex') })).rejects.toThrow(
        /WEBSITE_SERVICE_KEY must be at least 32 bytes/,
      );
    });
  });

  describe('service_key_rotation_without_downtime (scenario 33)', () => {
    it('step 1: K1 and K2 both work; step 3: K2 works and K1 → 401; no session is touched', async () => {
      const cookie = await signedInCookie();

      // Step 1 — the API gets WEBSITE_SERVICE_KEY_NEXT = K2 and redeploys.
      const step1 = await boot({ current: K1, next: K2 });
      try {
        await http(step1).get(`${INTERNAL}/ping`).set(withKey(K1)).expect(200);
        // Step 2 — the website switches to K2: still accepted.
        await http(step1).get(`${INTERNAL}/ping`).set(withKey(K2)).expect(200);
        await http(step1).get(`${INTERNAL}/ping`).set(withKey('wrong-key')).expect(401);
      } finally {
        await step1.close();
      }

      // Step 3 — K2 moves into WEBSITE_SERVICE_KEY, …_NEXT is cleared, the API redeploys.
      const step3 = await boot({ current: K2 });
      try {
        await http(step3).get(`${INTERNAL}/ping`).set(withKey(K2)).expect(200);
        const old = await http(step3).get(`${INTERNAL}/ping`).set(withKey(K1)).expect(401);
        expect(old.body).toMatchObject({ error: ErrorCode.SERVICE_KEY_INVALID });
        // No ERP user is signed out by any of it.
        await http(step3).get('/auth/me').set('Cookie', cookie).expect(200);
      } finally {
        await step3.close();
      }
    });
  });

  describe('website_writes_audited_as_website_actor_reads_not (scenario 34)', () => {
    it('a write made with the key: actor kind service, name website, no IP or device; reads make no entry', async () => {
      const id = randomUUID();
      const entriesAbout = () => db.auditEntry.findMany({ where: { entityId: id } });

      // Reads first: none of them is an entry.
      await http(app).get(`${INTERNAL}/ping`).set(withKey(K1)).expect(200);
      await http(app).get(`${INTERNAL}/ping`).set(withKey(K1)).set('X-Applicant-Ip', '41.234.12.9').expect(200);

      await http(app)
        .post(`${INTERNAL}/records/${id}`)
        .set(withKey(K1))
        .set('X-Applicant-Ip', '41.234.12.9')
        .set('User-Agent', 'website/1.0')
        .expect(201);

      const rows = await entriesAbout();
      expect(rows).toHaveLength(1);
      expect(rows[0]).toMatchObject({
        action: 'core.stage.update',
        actorKind: 'service',
        actorId: null,
        actorName: 'website',
        meta: { ip: null, userAgent: null },
      });
      expect(JSON.stringify(rows[0])).not.toContain('41.234.12.9');

      // Activity shows it as the website (the screen words it "Careers website" / "موقع الوظائف").
      const cookie = await signedInCookie();
      const res = await http(app)
        .get(`/audit/records/stage/${id}`)
        .set('Cookie', cookie)
        .expect(200);
      const entries = (res.body.data?.data ?? res.body.data) as Record<string, unknown>[];
      expect(entries).toHaveLength(1);
      expect(entries[0]).toMatchObject({
        service: 'website',
        actor: null,
        meta: { ip: null, userAgent: null },
      });
    });

    it('a refused write leaves no entry', async () => {
      const id = randomUUID();
      await http(app).post(`${INTERNAL}/records/${id}`).set(withKey('wrong-key')).expect(401);
      expect(await db.auditEntry.count({ where: { entityId: id } })).toBe(0);
    });
  });
});
