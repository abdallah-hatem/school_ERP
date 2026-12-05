import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { isRowScoped, type PermissionKey } from '@school-erp/shared';
import { appControllers, controllerSources, handlerTypes, routeHandlers } from '../../common/testing/controller-scan';
import { permissionDeclarationOf } from './decorators/permission.decorator';

/*
 * S17 (docs/CONVENTIONS.md → Review): an endpoint that takes the id of something one user may see and
 * another may not must have a test proving the other user can't reach it. This scan lists every such
 * route and fails CI on one without that test.
 *
 * A route is in the list when it takes an id —
 *   - in its path: `:id`, `:<something>Id`, a file's `:name`;
 *   - or in its body or query: an `employeeId`, `managerId`, `contractId(s)`, `jobId`,
 *     `applicationId`, `stageId` or `otherStageIds` (the ids whose rows a scope narrows; lookups such
 *     as a department or a template are the whole school's);
 * — and who may use it depends on the row:
 *   - its permission is row-scoped (own_stage / own_team / self — `isRowScoped`);
 *   - or one of its keys is whole-school at the guard but the service narrows every row to a scoped
 *     key (`SCOPED_IN_SERVICE`, each with where it does so);
 *   - or it is `@SignedIn` (each user's own notifications, devices, files).
 * Out of it: whole-school permissions (whoever holds one sees every row; the guard decides, and
 * `security-access-ceiling` / `permissions` test the guard), `@Public`, and `@ServiceKey` routes (the
 * website, one caller).
 *
 * The test is marked in an API e2e spec (`test/*.e2e-spec.ts`), above it, naming the route exactly as
 * the scan prints it:
 *
 *   // isolation: GET /hr/employees/:id, PATCH /hr/employees/:id
 *
 * and that spec must make the request — the method and the whole path, each parameter filled — in a
 * statement that asserts its answer: `.expect(404)` for a route with an id in its path (the row is
 * hidden, exactly as if missing: a 403 could be the guard refusing a mistyped role, never reaching
 * the row), `.expect(<status>)` for an id in the body or query (a list filtered to another stage
 * answers 200 with nothing of it — the test then checks the rows). No allow-list: write the test.
 */

const SRC = join(__dirname, '..', '..');
const E2E = join(SRC, '..', 'test');
const TSCONFIG = join(SRC, '..', 'tsconfig.json');
const PATH_ID = /^:(id|\w+Id|name)$/;
const SCOPED_INPUT = /^(body|query)\.(employee|manager|contract|job|application|stage|otherStage)Ids?$/;

/** Keys whole-school at the guard whose service narrows every row to a row-scoped key: key → where. */
export const SCOPED_IN_SERVICE: Partial<Record<PermissionKey, string>> = {
  'hr.contracts.manage':
    'ContractsService.loadForWrite, ContractPrintService and ContractSignedCopyService take only contracts inside both the hr.contracts.view and hr.contracts.manage scopes (else 404)',
  'core.audit.view':
    'AuditService.assertCanSee asks the owning module (hr-audit-access, recruitment-audit-access) whether the reader’s view scope covers the record (else 404)',
};

/**
 * Routes with an id in the path whose row is the whole school's, opened by everyone the guard lets
 * in, with its contents narrowed to the reader's scope — the test asserts the status it answers and
 * checks the contents, instead of a 404: route → why.
 */
export const OPEN_CONTAINERS: Record<string, string> = {
  'GET /hr/payroll-runs/:id':
    'a month’s run has no stage: every payroll viewer opens it, and its lines are only the ones their scope covers',
};

export interface IdRoute {
  route: string; // "GET /hr/employees/:id"
  needs: boolean;
  pathId: boolean;
  why: string;
}

export function idRoutes(): IdRoute[] {
  const sources = controllerSources(SRC);
  const types = handlerTypes([...new Set(sources.values())], TSCONFIG);
  const out: IdRoute[] = [];
  for (const h of routeHandlers(appControllers(SRC))) {
    const route = h.route.replace(/ \(.*$/, '');
    const pathId = h.path.split('/').some((s) => PATH_ID.test(s));
    const inputs = (types.get(`${h.controller.name}.${h.name}`)?.idInputs ?? []).filter((i) => SCOPED_INPUT.test(i));
    if (!pathId && !inputs.length) continue;
    const ids = [pathId ? 'path id' : '', ...inputs].filter(Boolean).join(', ');
    const d = permissionDeclarationOf(h.handler, h.controller);
    let needs = false;
    let why: string = d.kind;
    if (d.kind === 'permission') {
      const scoped = d.keys.filter((k) => isRowScoped(k) || k in SCOPED_IN_SERVICE);
      needs = scoped.length > 0;
      why = needs ? `scoped ${scoped.join(', ')}` : `whole-school ${d.keys.join(', ')}`;
    } else if (d.kind === 'signed-in') {
      needs = true;
      why = 'signed-in: each user’s own';
    }
    out.push({ route, needs, pathId: pathId && !(route in OPEN_CONTAINERS), why: `${why}; ${ids}` });
  }
  return out;
}

/** `route → spec files` from the `// isolation: …` lines of the specs. */
export function isolationMarkers(specs: { file: string; text: string }[]): Map<string, string[]> {
  const out = new Map<string, string[]>();
  for (const { file, text } of specs) {
    for (const m of text.matchAll(/\/\/\s*isolation:\s*(.+)$/gm)) {
      for (const route of m[1].split(',').map((r) => r.trim()).filter(Boolean)) {
        out.set(route, [...(out.get(route) ?? []), file]);
      }
    }
  }
  return out;
}

const escape = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/**
 * The request for `route` in a spec: `.<method>(` then the whole path in quotes or backticks, each
 * parameter a `${…}` or a literal segment, then the end of the path (a quote, or `?` for a query).
 */
export function requestPattern(route: string): RegExp {
  const [method, path] = route.split(' ');
  const segments = path
    .split('/')
    .filter(Boolean)
    .map((s) => (s.startsWith(':') ? '(?:\\$\\{[^}]+\\}|[\\w.-]+)' : escape(s)));
  return new RegExp(`\\.${method.toLowerCase()}\\(\\s*[\`'"]/${segments.join('/')}[\`'"?]`, 'g');
}

/** Whether `text` makes the request for `route` in a statement that asserts the answer. */
export function assertsRequest(text: string, route: string, pathId: boolean): boolean {
  const asserted = pathId ? /\.expect\(\s*404\s*\)/ : /\.expect\(\s*\d{3}\s*\)/;
  for (const m of text.matchAll(requestPattern(route))) {
    const end = text.indexOf(';', m.index);
    if (asserted.test(text.slice(m.index, end === -1 ? undefined : end))) return true;
  }
  return false;
}

/** What's wrong: routes that need a test and have none, markers naming nothing, markers with no asserted request. */
export function isolationGaps(routes: IdRoute[], specs: { file: string; text: string }[]): string[] {
  const markers = isolationMarkers(specs);
  const byRoute = new Map(routes.map((r) => [r.route, r]));
  const gaps: string[] = [];
  for (const r of routes) {
    if (r.needs && !markers.has(r.route)) gaps.push(`no isolation test: ${r.route} (${r.why})`);
  }
  for (const [route, files] of markers) {
    const r = byRoute.get(route);
    if (!r) gaps.push(`marker names no id route: ${route} (${files.join(', ')})`);
    else if (!r.needs) gaps.push(`marker on a route that needs none: ${route} (${r.why})`);
    else {
      for (const file of files) {
        const text = specs.find((s) => s.file === file)!.text;
        if (!assertsRequest(text, route, r.pathId)) {
          gaps.push(`${file} marks ${route} but makes no such request asserting ${r.pathId ? '.expect(404)' : '.expect(<status>)'}`);
        }
      }
    }
  }
  return gaps.sort();
}

describe('every id endpoint one user may see and another may not has an isolation test (S17)', () => {
  const routes = idRoutes();
  const specs = readdirSync(E2E)
    .filter((f) => f.endsWith('.e2e-spec.ts'))
    .map((file) => ({ file, text: readFileSync(join(E2E, file), 'utf8') }));

  it('finds the id routes, and the ones that need a test', () => {
    expect(routes.length).toBeGreaterThan(80);
    const needs = routes.filter((r) => r.needs);
    expect(needs.length).toBeGreaterThan(60);
    // The ones narrowed in the service, and the ids in a body or query, are in.
    expect(needs.map((r) => r.route)).toEqual(
      expect.arrayContaining([
        'POST /hr/contracts/:id/end',
        'GET /audit/records/:entityType/:entityId',
        'POST /hr/contracts/renew',
        'POST /hr/penalties',
      ]),
    );
  });

  it('every SCOPED_IN_SERVICE key is a whole-school key (a row-scoped one needs no entry)', () => {
    expect(Object.keys(SCOPED_IN_SERVICE).filter((k) => isRowScoped(k as PermissionKey))).toEqual([]);
  });

  it('every OPEN_CONTAINERS entry is a route in the list (a stale reason fails)', () => {
    const needed = new Set(routes.filter((r) => r.needs).map((r) => r.route));
    expect(Object.keys(OPEN_CONTAINERS).filter((r) => !needed.has(r))).toEqual([]);
  });

  it('no gap: each such route is marked above a test that makes the request and asserts it, and no marker is stale', () => {
    expect(isolationGaps(routes, specs)).toEqual([]);
  });

  it('the scan itself', () => {
    const routes: IdRoute[] = [
      { route: 'GET /a/:id', needs: true, pathId: true, why: 'x' },
      { route: 'POST /a/:id/b', needs: true, pathId: true, why: 'x' },
      { route: 'POST /a/:id/c', needs: true, pathId: true, why: 'x' },
      { route: 'POST /d', needs: true, pathId: false, why: 'x' },
      { route: 'GET /e/:id', needs: false, pathId: true, why: 'whole-school' },
    ];
    const specs = [
      {
        file: 'one.e2e-spec.ts',
        text: [
          '// isolation: GET /a/:id, POST /d',
          'await http(app).get(`/a/${x}`).expect(404);',
          "await http(app).post('/d').send({ employeeId }).expect(200);",
        ].join('\n'),
      },
      {
        file: 'two.e2e-spec.ts',
        text: [
          '// isolation: POST /a/:id/b, POST /a/:id/c, GET /e/:id, GET /gone/:id',
          // A 403 may be the guard: not proof.
          'await http(app).post(`/a/${x}/b`).expect(403);',
          // The prefix alone (another route) is not the route.
          'await http(app).post(`/a/${x}`).expect(404);',
          'refused(await http(app).post(`/a/${x}/c`));',
        ].join('\n'),
      },
    ];
    expect(isolationGaps(routes, specs)).toEqual([
      'marker names no id route: GET /gone/:id (two.e2e-spec.ts)',
      'marker on a route that needs none: GET /e/:id (whole-school)',
      'two.e2e-spec.ts marks POST /a/:id/b but makes no such request asserting .expect(404)',
      'two.e2e-spec.ts marks POST /a/:id/c but makes no such request asserting .expect(404)',
    ]);
    expect(isolationGaps(routes.slice(1, 2), [])).toEqual(['no isolation test: POST /a/:id/b (x)']);
    expect(assertsRequest("stageHead.get(`/files/${folder}/${name}`).expect(404);", 'GET /files/:folder/:name', true)).toBe(true);
    expect(assertsRequest("http(app).get(`/audit/records/employee/${id}`).expect(404);", 'GET /audit/records/:entityType/:entityId', true)).toBe(true);
    expect(assertsRequest('http(app).get(`/x/${id}?limit=1`).expect(404);', 'GET /x/:id', true)).toBe(true);
  });
});
