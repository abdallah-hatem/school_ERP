import {
  forwardingHeaderIn,
  isPrivatePeer,
  keyMatches,
  serviceKeyFrom,
  serviceKeyRefusal,
  underPrefix,
} from './service-key.pure';

/*
 * The service key's rules (recruitment plan T8, edge cases E44–E48; scenarios 32–33). Keys are
 * 48 random bytes in base64, as `openssl rand -base64 48` makes them.
 */

const K1 = 'Zk3n0q9Vt1x2Ww8Jr6yLp4Hs7Ua5Bc0Dd2Ee4Ff6Gg8Hh0Ii2Jj4Kk6Ll8Mm0Nn2Oo4Pp6Qq8Rr0Ss2Tt4Uu6V';
const K2 = 'Ab1Cd2Ef3Gh4Ij5Kl6Mn7Op8Qr9St0Uv1Wx2Yz3Ab4Cd5Ef6Gh7Ij8Kl9Mn0Op1Qr2St3Uv4Wx5Yz6Ab7Cd8E';
const ONLY_K1 = { current: K1, next: null };
const ROTATING = { current: K1, next: K2 };

const inside = (authorization?: string, headers: Record<string, string> = {}) => ({
  authorization,
  headers: { host: 'api:3001', ...(authorization ? { authorization } : {}), ...headers },
  peer: '172.18.0.7',
});

describe('serviceKeyFrom — Authorization: Service <key>', () => {
  it('reads the key; the scheme in any case', () => {
    expect(serviceKeyFrom(`Service ${K1}`)).toBe(K1);
    expect(serviceKeyFrom(`service ${K1}`)).toBe(K1);
    expect(serviceKeyFrom(`  Service   ${K1}  `)).toBe(K1);
  });

  it('nothing, another scheme, an empty or two-part key → none', () => {
    expect(serviceKeyFrom(undefined)).toBeNull();
    expect(serviceKeyFrom('')).toBeNull();
    expect(serviceKeyFrom(`Bearer ${K1}`)).toBeNull();
    expect(serviceKeyFrom('Service ')).toBeNull();
    expect(serviceKeyFrom(`Service ${K1} extra`)).toBeNull();
    expect(serviceKeyFrom(`Service${K1}`)).toBeNull();
  });
});

describe('keyMatches — SHA-256 digests compared with timingSafeEqual', () => {
  it('the current key matches', () => {
    expect(keyMatches(K1, ONLY_K1)).toBe(true);
  });

  it('E45 — a wrong key, a prefix of the key, the key with one more character → no', () => {
    expect(keyMatches('wrong-key', ONLY_K1)).toBe(false);
    expect(keyMatches(K1.slice(0, -1), ONLY_K1)).toBe(false);
    expect(keyMatches(`${K1}x`, ONLY_K1)).toBe(false);
    expect(keyMatches(K1.toLowerCase(), ONLY_K1)).toBe(false);
  });

  it('E46 — during rotation the current and the next key both match', () => {
    expect(keyMatches(K1, ROTATING)).toBe(true);
    expect(keyMatches(K2, ROTATING)).toBe(true);
    expect(keyMatches('wrong-key', ROTATING)).toBe(false);
  });

  it('E46 — after step 3 (K2 current, no next) the old key K1 no longer matches', () => {
    expect(keyMatches(K2, { current: K2, next: null })).toBe(true);
    expect(keyMatches(K1, { current: K2, next: null })).toBe(false);
  });

  it('the placeholder that fills an unset next slot never matches', () => {
    expect(keyMatches(`\0unset\0${K1}`, ONLY_K1)).toBe(false);
  });
});

describe('isPrivatePeer — the socket peer must be on the server’s private network', () => {
  it.each([
    '127.0.0.1',
    '::1',
    '10.0.1.4',
    '172.16.0.1',
    '172.18.0.7',
    '172.31.255.254',
    '192.168.1.20',
    'fd12:3456:789a::5',
    '::ffff:172.18.0.7',
    '::ffff:127.0.0.1',
  ])('%s is private', (ip) => {
    expect(isPrivatePeer(ip)).toBe(true);
  });

  it.each([
    '41.234.12.9',
    '8.8.8.8',
    '172.32.0.1',
    '172.15.255.255',
    '192.169.0.1',
    '100.64.0.1',
    '169.254.1.1',
    '2001:db8::1',
    'fe80::1',
    '::ffff:41.234.12.9',
    '',
    'unknown',
  ])('E45 — %s is not', (ip) => {
    expect(isPrivatePeer(ip)).toBe(false);
  });

  it('no peer at all is not private', () => {
    expect(isPrivatePeer(undefined)).toBe(false);
    expect(isPrivatePeer(null)).toBe(false);
  });
});

describe('forwardingHeaderIn — a proxy was on the way', () => {
  it.each([
    'x-forwarded-for',
    'x-forwarded-proto',
    'x-forwarded-host',
    'X-Forwarded-Server',
    'x-real-ip',
    'forwarded',
    'via',
    'cf-connecting-ip',
    'cf-ray',
    'CF-IPCountry',
    'true-client-ip',
  ])('E45 — %s', (header) => {
    expect(forwardingHeaderIn({ host: 'api', [header]: '41.234.12.9' })).toBe(header.toLowerCase());
  });

  it('the website’s own call carries none', () => {
    expect(
      forwardingHeaderIn({
        host: 'api:3001',
        authorization: `Service ${K1}`,
        'content-type': 'application/json',
        'x-applicant-ip': '41.234.12.9',
        'user-agent': 'node',
      }),
    ).toBeNull();
  });
});

describe('underPrefix — @ServiceKey routes live under /internal/website/v1/', () => {
  const prefix = '/internal/website/v1/';
  it('a route under it', () => {
    expect(underPrefix('/internal/website/v1/jobs', prefix)).toBe(true);
    expect(underPrefix('internal/website/v1/jobs/:publicId', prefix)).toBe(true);
    expect(underPrefix('/internal/website/v1', prefix)).toBe(true);
  });

  it('anything else', () => {
    expect(underPrefix('/hr/employees', prefix)).toBe(false);
    expect(underPrefix('/internal/website/v10/jobs', prefix)).toBe(false);
    expect(underPrefix('/internal/website/v2/jobs', prefix)).toBe(false);
    expect(underPrefix('/internal/websites/v1/jobs', prefix)).toBe(false);
  });
});

describe('serviceKeyRefusal — one decision, every cause named for the log', () => {
  it('scenario 32(g) — from inside, a private address, the key → passes', () => {
    expect(serviceKeyRefusal(inside(`Service ${K1}`), ONLY_K1)).toBeNull();
  });

  it('scenario 32(a) — no Authorization → missing', () => {
    expect(serviceKeyRefusal(inside(), ONLY_K1)).toBe('missing');
  });

  it('scenario 32(c) — a session cookie alone, or a bearer token → missing (a session is never looked at)', () => {
    expect(serviceKeyRefusal(inside(undefined, { cookie: 'erp_access=eyJ…' }), ONLY_K1)).toBe('missing');
    expect(serviceKeyRefusal(inside('Bearer eyJhbGciOi'), ONLY_K1)).toBe('missing');
  });

  it('scenario 32(b) — a wrong key → wrong', () => {
    expect(serviceKeyRefusal(inside('Service wrong-key'), ONLY_K1)).toBe('wrong');
  });

  it('scenario 32(f) — the right key carrying CF-Connecting-IP → forwarded', () => {
    expect(
      serviceKeyRefusal(inside(`Service ${K1}`, { 'cf-connecting-ip': '41.234.12.9' }), ONLY_K1),
    ).toBe('forwarded');
  });

  it('E45 — the right key with X-Forwarded-For from Traefik → forwarded', () => {
    expect(
      serviceKeyRefusal(inside(`Service ${K1}`, { 'x-forwarded-for': '41.234.12.9' }), ONLY_K1),
    ).toBe('forwarded');
  });

  it('E45 — the right key from a public peer → public-peer', () => {
    expect(
      serviceKeyRefusal({ ...inside(`Service ${K1}`), peer: '41.234.12.9' }, ONLY_K1),
    ).toBe('public-peer');
  });

  it('E46 — rotation: K1 and K2 pass while both are set; after step 3 K1 is wrong', () => {
    expect(serviceKeyRefusal(inside(`Service ${K1}`), ROTATING)).toBeNull();
    expect(serviceKeyRefusal(inside(`Service ${K2}`), ROTATING)).toBeNull();
    expect(serviceKeyRefusal(inside(`Service ${K2}`), { current: K2, next: null })).toBeNull();
    expect(serviceKeyRefusal(inside(`Service ${K1}`), { current: K2, next: null })).toBe('wrong');
  });
});
