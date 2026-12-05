// Tests for the `api-domain-is-pure` rule in .dependency-cruiser.cjs (RULES.md D35 / M4): a module's
// domain/ folder imports only its own folder and @school-erp/shared. Each test writes a throwaway
// apps/api/src tree in a temp folder and runs dependency-cruiser there with the repo's config, so the
// fixtures are never part of `pnpm deps:check`. Runs with the unit tests (`pnpm test` →
// `pnpm test:scripts`), so on CI. The last test checks the other half of D35: where domain/ folders
// may exist.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, mkdirSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const config = join(root, '.dependency-cruiser.cjs');
const depcruise = join(root, 'node_modules', '.bin', 'depcruise');
const RULE = 'api-domain-is-pure';
const M = 'apps/api/src/modules';

/** Writes `files` into a temp folder, cruises its apps/api/src, returns `from → to` per violation. */
function violations(files) {
  const dir = mkdtempSync(join(tmpdir(), 'domain-purity-'));
  try {
    for (const [path, text] of Object.entries(files)) {
      mkdirSync(dirname(join(dir, path)), { recursive: true });
      writeFileSync(join(dir, path), text);
    }
    const run = spawnSync(depcruise, ['apps/api/src', '--config', config, '--output-type', 'json'], {
      cwd: dir,
      encoding: 'utf8',
    });
    assert.ok(run.stdout, `dependency-cruiser printed nothing: ${run.stderr}`);
    const { summary } = JSON.parse(run.stdout);
    return summary.violations
      .filter((v) => v.rule.name === RULE)
      .map((v) => `${v.from} → ${v.to}`)
      .sort();
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

const PURE = `import { Money } from '@school-erp/shared';\nimport { round } from './rounding';\nexport const fee = (m: Money) => round(m);\n`;

test('a domain file importing @nestjs/common fails', () => {
  assert.deepEqual(
    violations({
      [`${M}/fees/domain/discount.ts`]: `import { Injectable } from '@nestjs/common';\nexport const x = Injectable;\n`,
    }),
    [`${M}/fees/domain/discount.ts → @nestjs/common`],
  );
});

test('a domain file importing a repository fails', () => {
  assert.deepEqual(
    violations({
      [`${M}/fees/repositories/invoices.repository.ts`]: `export class InvoicesRepository {}\n`,
      [`${M}/fees/domain/instalments.ts`]: `import { InvoicesRepository } from '../repositories/invoices.repository';\nexport const r = InvoicesRepository;\n`,
    }),
    [`${M}/fees/domain/instalments.ts → ${M}/fees/repositories/invoices.repository.ts`],
  );
});

test('a domain file importing @prisma/client fails, a type-only import too', () => {
  assert.deepEqual(
    violations({
      [`${M}/exams/domain/grades.ts`]: `import { Prisma } from '@prisma/client';\nexport const d = Prisma;\n`,
      [`${M}/exams/domain/types.ts`]: `import type { Mark } from '@prisma/client';\nexport type M = Mark;\n`,
    }),
    [`${M}/exams/domain/grades.ts → @prisma/client`, `${M}/exams/domain/types.ts → @prisma/client`],
  );
});

test('services, src/database, common and Node I/O are refused as well', () => {
  assert.deepEqual(
    violations({
      [`${M}/fees/services/fees.service.ts`]: `export class FeesService {}\n`,
      'apps/api/src/database/database.service.ts': `export class DatabaseService {}\n`,
      'apps/api/src/common/money.ts': `export const m = 1;\n`,
      [`${M}/fees/domain/a.ts`]: `import { FeesService } from '../services/fees.service';\nexport const a = FeesService;\n`,
      [`${M}/fees/domain/b.ts`]: `import { DatabaseService } from '../../../database/database.service';\nexport const b = DatabaseService;\n`,
      [`${M}/fees/domain/c.ts`]: `import { m } from '../../../common/money';\nexport const c = m;\n`,
      [`${M}/fees/domain/d.ts`]: `import { readFileSync } from 'node:fs';\nimport http from 'http';\nexport const d = [readFileSync, http];\n`,
    }),
    [
      `${M}/fees/domain/a.ts → ${M}/fees/services/fees.service.ts`,
      `${M}/fees/domain/b.ts → apps/api/src/database/database.service.ts`,
      `${M}/fees/domain/c.ts → apps/api/src/common/money.ts`,
      `${M}/fees/domain/d.ts → fs`, // node:fs resolves to the built-in fs
      `${M}/fees/domain/d.ts → http`,
    ].sort(),
  );
});

test("another module's domain is outside the folder, so it fails", () => {
  assert.deepEqual(
    violations({
      [`${M}/hr/domain/rounding.ts`]: `export const round = (n: number) => n;\n`,
      [`${M}/fees/domain/x.ts`]: `import { round } from '../../hr/domain/rounding';\nexport const x = round;\n`,
    }),
    [`${M}/fees/domain/x.ts → ${M}/hr/domain/rounding.ts`],
  );
});

test("a sub-area's domain folder (modules/hr/payroll/domain) is covered without a list", () => {
  assert.deepEqual(
    violations({
      [`${M}/hr/payroll/domain/tax.ts`]: `import { Injectable } from '@nestjs/common';\nexport const t = Injectable;\n`,
    }),
    [`${M}/hr/payroll/domain/tax.ts → @nestjs/common`],
  );
});

test('a clean domain file (own folder and @school-erp/shared) passes, and specs may load fixtures', () => {
  assert.deepEqual(
    violations({
      [`${M}/fees/domain/rounding.ts`]: `export const round = (n: unknown) => n;\n`,
      [`${M}/fees/domain/fee.ts`]: PURE,
      [`${M}/fees/domain/index.ts`]: `export * from './fee';\nexport * from './rounding';\n`,
      [`${M}/fees/domain/fee.spec.ts`]: `import { Test } from '@nestjs/testing';\nimport { fee } from './index';\nexport const s = [Test, fee];\n`,
      [`${M}/fees/services/fees.service.ts`]: `import { Injectable } from '@nestjs/common';\nimport { fee } from '../domain';\nexport const s = [Injectable, fee];\n`,
    }),
    [],
  );
});

// The other half of D35: full domain modelling only where the rules are heavy (CLAUDE.md) — fees,
// exams, and HR's payroll and penalties. A domain/ folder anywhere else fails; widening this list is
// a reviewed change to this file.
const DOMAIN_MODULES = ['fees', 'exams', 'hr'];

test('domain/ folders exist only in fees, exams and hr', () => {
  const found = [];
  const walk = (dir) => {
    for (const entry of readdirSync(join(root, dir), { withFileTypes: true })) {
      if (!entry.isDirectory()) continue;
      const path = `${dir}/${entry.name}`;
      if (entry.name === 'domain') found.push(path);
      else walk(path);
    }
  };
  walk(M);
  assert.ok(found.includes(`${M}/hr/domain`), 'the scan found no domain/ folder: is the path right?');
  const outside = found.filter((p) => !DOMAIN_MODULES.includes(p.split('/')[4]));
  assert.deepEqual(outside, [], `domain/ folders outside ${DOMAIN_MODULES.join(', ')} (CLAUDE.md → Full domain modelling)`);
});
