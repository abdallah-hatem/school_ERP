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
 *       <table>`), a nested write in a `data` object (`answers: { create: … }`, the relation's
 *       model), or a `BaseRepository` subclass's model (`super(db, '<model>')`). A file outside
 *       every module (`src/common/`, `src/database/`, …) writes nothing, except the shared helpers
 *       in `SHARED_WRITERS`, each with the tables it may write and why.
 * The import rules (eslint boundaries, dependency-cruiser) already stop a module from reaching
 * another's repository; these catch a repository that queries another module's model itself.
 */

const SRC = __dirname;
const SCHEMA = join(SRC, '..', 'prisma', 'schema.prisma');

const WRITE_METHODS = 'create|createMany|createManyAndReturn|update|updateMany|updateManyAndReturn|upsert|delete|deleteMany';
const NESTED_WRITES = 'create|createMany|connectOrCreate|update|updateMany|upsert|delete|deleteMany';

/** Files outside every module that write tables: the tables, and why. */
export const SHARED_WRITERS: Record<string, { tables: string[]; reason: string }> = {
  'common/repositories/counters.ts': {
    tables: ['counters'],
    reason: 'the one shared sequence table (employee codes, application references) — each module asks it for its next number',
  },
};

type Owners = {
  models: Map<string, string>;
  tables: Map<string, string>;
  modelTables: Map<string, string>;
  relations: Map<string, Set<string>>;
};

function tsFiles(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) return tsFiles(path);
    return entry.name.endsWith('.ts') && !entry.name.endsWith('.spec.ts') ? [path] : [];
  });
}

const delegate = (model: string) => model[0].toLowerCase() + model.slice(1);

/**
 * Model delegate (`employeeContract`) and table (`employee_contracts`) → owning section; and each
 * relation field's name → the delegates it can point at (for nested writes).
 */
export function schemaOwners(schema: string): Owners {
  const models = new Map<string, string>();
  const tables = new Map<string, string>();
  const modelTables = new Map<string, string>();
  const fields: [string, string][] = [];
  let section = '';
  let model = '';
  for (const line of schema.split('\n')) {
    const header = /^\/\/ ── (\w+)/.exec(line);
    if (header) section = header[1];
    const start = /^model (\w+) \{/.exec(line);
    if (start) {
      model = start[1];
      models.set(delegate(model), section);
    }
    if (/^\}/.test(line)) model = '';
    const map = /@@map\("(\w+)"\)/.exec(line);
    if (map && model) {
      tables.set(map[1], section);
      modelTables.set(delegate(model), map[1]);
    }
    const field = /^\s+(\w+)\s+([A-Z]\w*)(\[\])?\??(\s|$)/.exec(line);
    if (field && model) fields.push([field[1], field[2]]);
  }
  const relations = new Map<string, Set<string>>();
  for (const [name, type] of fields) {
    if (!models.has(delegate(type))) continue;
    relations.set(name, new Set([...(relations.get(name) ?? []), delegate(type)]));
  }
  return { models, tables, modelTables, relations };
}

/** The module a file under src/ belongs to for table ownership, or null (common, database, …). */
export function ownerOfFile(rel: string): string | null {
  return /^modules\/([^/]+)\//.exec(rel)?.[1] ?? (rel.startsWith('core/') ? 'core' : null);
}

/** `file: what` for every write in `text` to a model or table `area` doesn't own. */
export function foreignWrites(rel: string, text: string, owners: Owners): string[] {
  const area = ownerOfFile(rel);
  const shared = SHARED_WRITERS[rel];
  const tableOf = (model: string) => owners.modelTables.get(model) ?? model;
  /** Whether this file may write `model` (a delegate) or `table`. */
  const mayWrite = (owner: string, table: string) => (area ? owner === area : (shared?.tables.includes(table) ?? false));
  const whose = (owner: string) => `${owner}'s table${area ? '' : ', written outside every module'}`;
  const out: string[] = [];
  for (const m of text.matchAll(new RegExp(`\\.(\\w+)\\s*\\.\\s*(${WRITE_METHODS})\\s*\\(`, 'g'))) {
    const owner = owners.models.get(m[1]);
    if (owner && !mayWrite(owner, tableOf(m[1]))) out.push(`${rel}: ${m[1]}.${m[2]} (${whose(owner)})`);
  }
  for (const m of text.matchAll(/\b(INSERT\s+INTO|UPDATE|DELETE\s+FROM)\s+"?(\w+)"?/gi)) {
    const owner = owners.tables.get(m[2]);
    if (owner && !mayWrite(owner, m[2])) out.push(`${rel}: ${m[1].toUpperCase()} ${m[2]} (${whose(owner)})`);
  }
  // Nested writes: `<relation>: { create: … }` writes the relation's model. A field name several
  // models use counts as foreign only when none of its models is this file's.
  for (const m of text.matchAll(new RegExp(`\\b(\\w+)\\s*:\\s*\\{\\s*(${NESTED_WRITES})\\s*:`, 'g'))) {
    const targets = [...(owners.relations.get(m[1]) ?? [])];
    if (!targets.length || targets.some((t) => mayWrite(owners.models.get(t)!, tableOf(t)))) continue;
    out.push(`${rel}: ${m[1]}: { ${m[2]} } (${whose(owners.models.get(targets[0])!)}: ${targets.join(', ')})`);
  }
  // A BaseRepository subclass writes the model it names.
  if (/extends BaseRepository\b/.test(text)) {
    for (const m of text.matchAll(/super\(\s*[\w.]+\s*,\s*['"](\w+)['"]/g)) {
      const owner = owners.models.get(m[1]);
      if (owner && !mayWrite(owner, tableOf(m[1]))) out.push(`${rel}: BaseRepository of ${m[1]} (${whose(owner)})`);
    }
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
    // Outside every module: nothing, unless SHARED_WRITERS names the table.
    expect(foreignWrites('common/utils/x.ts', text, fixture)).toEqual([
      "common/utils/x.ts: employee.update (hr's table, written outside every module)",
      "common/utils/x.ts: auditEntry.create (core's table, written outside every module)",
      "common/utils/x.ts: UPDATE audit_entries (core's table, written outside every module)",
    ]);
  });

  it('the scan itself: nested writes, BaseRepository subclasses and the shared writers', () => {
    const fixture = schemaOwners(
      [
        '// ── core ──',
        'model Counter {',
        '  name String @id',
        '  @@map("counters")',
        '}',
        'model AuditEntry {',
        '  employee   Employee? @relation(fields: [employeeId], references: [id])',
        '  @@map("audit_entries")',
        '}',
        '// ── hr ──',
        'model Employee {',
        '  auditEntries AuditEntry[]',
        '  photos       Photo[]',
        '  @@map("employees")',
        '}',
        'model Photo {',
        '  @@map("photos")',
        '}',
      ].join('\n'),
    );
    expect(fixture.relations.get('auditEntries')).toEqual(new Set(['auditEntry']));
    const nested = 'await this.db.employee.update({ where: { id }, data: { auditEntries: { create: [x] }, photos: { deleteMany: {} } } });';
    expect(foreignWrites('modules/hr/x.repository.ts', nested, fixture)).toEqual([
      "modules/hr/x.repository.ts: auditEntries: { create } (core's table: auditEntry)",
    ]);
    const base = "export class R extends BaseRepository<A, B, C> {\n  constructor(db: DatabaseService) {\n    super(db, 'auditEntry');\n  }\n}";
    expect(foreignWrites('modules/hr/r.repository.ts', base, fixture)).toEqual([
      "modules/hr/r.repository.ts: BaseRepository of auditEntry (core's table)",
    ]);
    expect(foreignWrites('core/audit/r.repository.ts', base, fixture)).toEqual([]);
    const counters = 'await client.$queryRaw`INSERT INTO counters (name) VALUES (1)`;';
    expect(foreignWrites('common/repositories/counters.ts', counters, fixture)).toEqual([]);
    expect(foreignWrites('common/other.ts', counters, fixture)).toEqual([
      "common/other.ts: INSERT INTO counters (core's table, written outside every module)",
    ]);
  });

  it('every SHARED_WRITERS entry is a file that exists, with tables the schema has and a reason', () => {
    for (const [file, entry] of Object.entries(SHARED_WRITERS)) {
      expect(files.map((f) => relative(SRC, f))).toContain(file);
      for (const t of entry.tables) expect(owners.tables.has(t)).toBe(true);
      expect(entry.reason.length).toBeGreaterThan(20);
    }
  });
});
