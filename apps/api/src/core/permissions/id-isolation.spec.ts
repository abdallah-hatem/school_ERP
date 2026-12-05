import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { isRowScoped } from '@school-erp/shared';
import { appControllers, routeHandlers } from '../../common/testing/controller-scan';
import { permissionDeclarationOf } from './decorators/permission.decorator';

/*
 * S17 (docs/CONVENTIONS.md → Review): an endpoint that takes the id of something one user may see and
 * another may not must have a test proving the other user can't reach it. This scan lists every route
 * with an id in its path (`:id`, `:<something>Id`, a file's `:name`) and sorts it:
 *
 *   - needs a test: its permission is row-scoped (own_stage / own_team / self — `isRowScoped`), or it is
 *     `@SignedIn` (each user's own notifications, devices, files);
 *   - doesn't: a whole-school permission (whoever holds it sees every row; the permission guard
 *     decides, and `security-access-ceiling` / `permissions` test the guard), `@Public`, or a
 *     `@ServiceKey` route (the website, one caller).
 *
 * A route that needs a test is covered by a line in an API e2e spec (`test/*.e2e-spec.ts`), above the
 * test that proves it, naming it exactly as the scan prints it:
 *
 *   // isolation: GET /hr/employees/:id, PATCH /hr/employees/:id
 *
 * and that spec must call the route's path (its text before the first parameter). No allow-list: write
 * the test. A marker naming a route that doesn't exist or doesn't need one fails too.
 */

const SRC = join(__dirname, '..', '..');
const E2E = join(SRC, '..', 'test');
const ID_PARAM = /^:(id|\w+Id|name)$/;

export interface IdRoute {
  route: string; // "GET /hr/employees/:id"
  needs: boolean;
  why: string;
}

function idRoutes(): IdRoute[] {
  const out: IdRoute[] = [];
  for (const h of routeHandlers(appControllers(SRC))) {
    const route = h.route.replace(/ \(.*$/, '');
    const params = route.split(' ')[1].split('/').filter((s) => s.startsWith(':'));
    if (!params.some((p) => ID_PARAM.test(p))) continue;
    const d = permissionDeclarationOf(h.handler, h.controller);
    if (d.kind === 'permission') {
      const scoped = d.keys.filter((k) => isRowScoped(k));
      out.push(
        scoped.length
          ? { route, needs: true, why: `row-scoped ${scoped.join(', ')}` }
          : { route, needs: false, why: `whole-school ${d.keys.join(', ')}` },
      );
    } else if (d.kind === 'signed-in') out.push({ route, needs: true, why: 'signed-in: each user’s own' });
    else out.push({ route, needs: false, why: d.kind });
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

/** The route's path before its first parameter: "/hr/employees/". */
export const staticPrefix = (route: string) => route.split(' ')[1].split(/:\w+/)[0];

/** What's wrong: routes that need a test and have none, markers naming nothing, markers in a spec that never calls the path. */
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
        // The markers themselves name the path: look at the rest of the spec.
        const text = specs.find((s) => s.file === file)!.text.replace(/\/\/\s*isolation:.*$/gm, '');
        if (!text.includes(staticPrefix(route))) gaps.push(`${file} marks ${route} but never calls ${staticPrefix(route)}`);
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
    expect(routes.filter((r) => r.needs).length).toBeGreaterThan(40);
  });

  it('no gap: each such route is marked in a spec that calls it, and no marker is stale', () => {
    expect(isolationGaps(routes, specs)).toEqual([]);
  });

  it('the scan itself', () => {
    const routes: IdRoute[] = [
      { route: 'GET /a/:id', needs: true, why: 'x' },
      { route: 'POST /a/:id/b', needs: true, why: 'x' },
      { route: 'GET /c/:id', needs: false, why: 'whole-school' },
    ];
    const specs = [
      { file: 'one.e2e-spec.ts', text: "// isolation: GET /a/:id\nawait http(app).get(`/a/${x}`);" },
      { file: 'two.e2e-spec.ts', text: '// isolation: POST /a/:id/b, GET /c/:id, GET /gone/:id\n' },
    ];
    expect(isolationGaps(routes, specs)).toEqual([
      'marker names no id route: GET /gone/:id (two.e2e-spec.ts)',
      'marker on a route that needs none: GET /c/:id (whole-school)',
      'two.e2e-spec.ts marks POST /a/:id/b but never calls /a/',
    ]);
    expect(isolationGaps(routes.slice(1), [])).toEqual(['no isolation test: POST /a/:id/b (x)']);
    expect(staticPrefix('GET /hr/payroll-runs/:id/lines/:lineId')).toBe('/hr/payroll-runs/');
  });
});
