import { readdirSync, readFileSync } from 'node:fs';
import { join, relative } from 'node:path';
import { MODULE_METADATA } from '@nestjs/common/constants';

/*
 * Module walls the import rules can't see (docs/ARCHITECTURE.md → Table ownership, §3; CLAUDE.md:
 * "Reading other modules' tables is allowed; writing them is not").
 *
 * D10 — a repository never leaves its module: no `@Module({ exports })` and no `index.ts` (a front
 *       door) names one. Another module goes through the exported service.
 * D11 — only the owning module writes its tables. Each model's owner is the `// ── <owner>` section
 *       of `prisma/schema.prisma` it sits in. A file under `src/modules/<m>/` writes only `<m>`'s
 *       models, and a file under `src/core/` only core's — through the Prisma client
 *       (`.<model>.create|update|upsert|delete…(`) or raw SQL (`INSERT INTO / UPDATE / DELETE FROM
 *       <table>`). `src/common/` is technical and not a module (the shared `counters` helper).
 * The import rules (eslint boundaries, dependency-cruiser) already stop a module from reaching
 * another's repository; these catch a repository that queries another module's model itself.
 */

const SRC = __dirname;
const SCHEMA = join(SRC, '..', 'prisma', 'schema.prisma');

const WRITE_METHODS = 'create|createMany|createManyAndReturn|update|updateMany|updateManyAndReturn|upsert|delete|deleteMany';

function tsFiles(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) return tsFiles(path);
    return entry.name.endsWith('.ts') && !entry.name.endsWith('.spec.ts') ? [path] : [];
  });
}

/** Model delegate (`employeeContract`) and table (`employee_contracts`) → owning section. */
export function schemaOwners(schema: string): { models: Map<string, string>; tables: Map<string, string> } {
  const models = new Map<string, string>();
  const tables = new Map<string, string>();
  let section = '';
  let model = '';
  for (const line of schema.split('\n')) {
    const header = /^\/\/ ── (\w+)/.exec(line);
    if (header) section = header[1];
    const start = /^model (\w+) \{/.exec(line);
    if (start) {
      model = start[1];
      models.set(model[0].toLowerCase() + model.slice(1), section);
    }
    const map = /@@map\("(\w+)"\)/.exec(line);
    if (map && model) tables.set(map[1], section);
  }
  return { models, tables };
}

/** The module a file under src/ belongs to for table ownership, or null (common, database, …). */
export function ownerOfFile(rel: string): string | null {
  return /^modules\/([^/]+)\//.exec(rel)?.[1] ?? (rel.startsWith('core/') ? 'core' : null);
}

/** `file: what` for every write in `text` to a model or table `area` doesn't own. */
export function foreignWrites(
  rel: string,
  text: string,
  owners: { models: Map<string, string>; tables: Map<string, string> },
): string[] {
  const area = ownerOfFile(rel);
  if (!area) return [];
  const out: string[] = [];
  for (const m of text.matchAll(new RegExp(`\\.(\\w+)\\s*\\.\\s*(${WRITE_METHODS})\\s*\\(`, 'g'))) {
    const owner = owners.models.get(m[1]);
    if (owner && owner !== area) out.push(`${rel}: ${m[1]}.${m[2]} (${owner}'s table)`);
  }
  for (const m of text.matchAll(/\b(INSERT\s+INTO|UPDATE|DELETE\s+FROM)\s+"?(\w+)"?/gi)) {
    const owner = owners.tables.get(m[2]);
    if (owner && owner !== area) out.push(`${rel}: ${m[1].toUpperCase()} ${m[2]} (${owner}'s table)`);
  }
  return out;
}

describe('module walls: repositories stay home, and only the owner writes its tables (D10, D11)', () => {
  const owners = schemaOwners(readFileSync(SCHEMA, 'utf8'));
  const files = tsFiles(SRC);

  it('reads every model’s owner from the schema sections', () => {
    expect(owners.models.size).toBeGreaterThan(40);
    expect(owners.tables.size).toBe(owners.models.size);
    expect([...new Set(owners.models.values())].sort()).toEqual(['accounting', 'core', 'hr', 'recruitment']);
    expect(owners.models.get('employee')).toBe('hr');
    expect(owners.tables.get('audit_entries')).toBe('core');
  });

  it('D11 — no module writes another module’s table', () => {
    const writes = files.flatMap((f) => foreignWrites(relative(SRC, f), readFileSync(f, 'utf8'), owners));
    expect(writes).toEqual([]);
  });

  it('D10 — no @Module exports a repository', () => {
    const exported = files
      .filter((f) => /^(modules|core)\//.test(relative(SRC, f)) && f.endsWith('.module.ts'))
      .flatMap((f) => {
        // eslint-disable-next-line @typescript-eslint/no-require-imports -- load each module file
        const mod = require(f) as Record<string, unknown>;
        return Object.values(mod).flatMap((value) => {
          if (typeof value !== 'function') return [];
          const list = (Reflect.getMetadata(MODULE_METADATA.EXPORTS, value) ?? []) as unknown[];
          return list
            .map((x) => (typeof x === 'function' ? x.name : ''))
            .filter((name) => /Repository$/.test(name))
            .map((name) => `${relative(SRC, f)}: ${name}`);
        });
      });
    expect(exported).toEqual([]);
  });

  it('D10 — no front door (index.ts of a module or core area) names a repository', () => {
    const named = files
      .filter((f) => /^(modules|core)\/.+\/index\.ts$/.test(relative(SRC, f)))
      .filter((f) => /Repository\b|\/repositories\/|\.repository['"]/.test(readFileSync(f, 'utf8')))
      .map((f) => relative(SRC, f));
    expect(named).toEqual([]);
  });

  it('the scan itself: catches a foreign write by the client and by raw SQL, passes the owner’s own', () => {
    const fixture = schemaOwners(
      ['// ── core ──', 'model AuditEntry {', '  @@map("audit_entries")', '}', '// ── hr ──', 'model Employee {', '  @@map("employees")', '}'].join('\n'),
    );
    const text = [
      'await this.db.employee.update({ where: { id } });',
      'await tx.auditEntry.create({ data });',
      'await this.db.$executeRaw`UPDATE audit_entries SET x = 1`;',
      'await this.db.auditEntry.findMany({});',
    ].join('\n');
    expect(foreignWrites('modules/hr/x/repositories/x.repository.ts', text, fixture)).toEqual([
      "modules/hr/x/repositories/x.repository.ts: auditEntry.create (core's table)",
      "modules/hr/x/repositories/x.repository.ts: UPDATE audit_entries (core's table)",
    ]);
    expect(foreignWrites('core/audit/repositories/a.repository.ts', text, fixture)).toEqual([
      "core/audit/repositories/a.repository.ts: employee.update (hr's table)",
    ]);
    expect(foreignWrites('common/repositories/counters.ts', text, fixture)).toEqual([]);
  });
});
