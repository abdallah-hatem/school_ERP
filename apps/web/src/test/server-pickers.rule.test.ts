import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { RuleTester, type Rule } from 'eslint';
import tseslint from 'typescript-eslint';
import { describe, it } from 'vitest';

/*
 * D38 (CONVENTIONS → Lists): lint `local/server-pickers` (tooling/eslint/frontend-rules.mjs). A
 * picker's fixed `options` / `groups` built from the API's record types fails — the picker must take
 * `server` (`useServerOptions`) and let the API search. Static and config lists pass. Type-aware: the
 * code below is checked as a file of this app, so `@school-erp/shared`'s record types resolve.
 */

const WEB = fileURLToPath(new URL('../..', import.meta.url));
// A path inside the app (it needn't exist): the project service types it with the app's tsconfig.
const FILE = join(WEB, 'src', 'test', 'server-pickers-fixture.tsx');

// Loaded by URL: the plugin is plain JS outside src/ (no type declarations).
const pluginUrl = new URL('../../../../tooling/eslint/frontend-rules.mjs', import.meta.url).href;
const { localPlugin } = (await import(/* @vite-ignore */ pluginUrl)) as { localPlugin: { rules: Record<string, Rule.RuleModule> } };

// The first case builds the app's type program (seconds on CI), so each case gets a minute.
const TIMEOUT = 60_000;
RuleTester.describe = describe;
RuleTester.it = (name: string, fn: () => void) => it(name, fn, TIMEOUT);
RuleTester.itOnly = (name: string, fn: () => void) => it.only(name, fn, TIMEOUT);

const tester = new RuleTester({
  languageOptions: {
    parser: tseslint.parser,
    parserOptions: {
      ecmaFeatures: { jsx: true },
      projectService: { allowDefaultProject: ['src/test/*.tsx'] },
      tsconfigRootDir: WEB,
    },
  },
});

const HEAD = `
import type { AuditActor, EmployeeSummary, NamedRef, PenaltyActionItem, Stage } from '@school-erp/shared';
import { useMemo } from 'react';
declare function SelectField(p: { options?: readonly { value: string; label: string }[]; groups?: unknown; server?: unknown }): null;
declare function FilterSelect(p: { options?: readonly { value: string; label: string }[]; server?: unknown }): null;
declare function Combobox(p: { options?: readonly { value: string; label: string }[]; server?: unknown }): null;
declare function useServerOptions(o: unknown): { options: []; onQueryChange: () => void; loading: boolean };
declare const employees: EmployeeSummary[];
declare const stages: readonly NamedRef[];
declare const actions: Map<string, PenaltyActionItem & { isActive: boolean }>;
declare const stageRefs: Pick<Stage, 'id' | 'nameEn'>[];
declare const byId: Record<string, EmployeeSummary>;
declare const people: AuditActor[];
declare const counts: Record<string, number>;
declare const t: (k: string) => string;
const WORK_SYSTEMS = ['FULL_TIME', 'PART_TIME'] as const;
const MONTHS = [1, 2, 3];
`;
const code = (body: string) => ({ code: `${HEAD}\n${body}`, filename: FILE });
const fails = (body: string, prop = 'options', type = 'EmployeeSummary[]') => ({
  ...code(body),
  errors: [{ messageId: 'records', data: { prop, type } }],
});

tester.run('server-pickers', localPlugin.rules['server-pickers']!, {
  valid: [
    // Records through the server search.
    code(`const s = useServerOptions({ load: () => null }); export const a = <SelectField server={s} />;`),
    // Static / config lists: an enum, months, literal options.
    code(`export const a = <SelectField options={WORK_SYSTEMS.map((w) => ({ value: w, label: t(w) }))} />;`),
    code(`const opts = MONTHS.map((m) => ({ value: String(m), label: String(m) })); export const a = <FilterSelect options={opts} />;`),
    code(`export const a = <Combobox options={[{ value: 'a', label: 'A' }]} />;`),
    // One record (the chosen one) inside a server object is not a list of records.
    code(`const e = employees[0]!; export const a = <SelectField server={{ options: [{ value: e.id, label: e.nameEn }], onQueryChange: () => undefined, loading: false }} />;`),
    // A figure or a single record taken from a list isn't the list.
    code(`export const a = <FilterSelect options={[{ value: 'n', label: String(employees.length) }]} />;`),
    code(`const e = employees.find((x) => x.code === 'A'); export const a = <SelectField options={e ? [{ value: e.id, label: e.nameEn }] : []} />;`),
    // A `let` reassigned later isn't followed; a dictionary of numbers isn't records; a helper with arguments
    // is judged by its arguments.
    code(`let opts: { value: string; label: string }[] = employees.map((e) => ({ value: e.id, label: e.nameEn })); opts = []; export const a = <SelectField options={opts} />;`),
    code(`export const a = <SelectField options={Object.entries(counts).map(([k, n]) => ({ value: k, label: String(n) }))} />;`),
    code(`function build(n: number) { return MONTHS.slice(0, n).map((m) => ({ value: String(m), label: String(m) })); } export const a = <SelectField options={build(2)} />;`),
    // A DOM element's attribute is not a picker.
    code(`export const a = <div data-options={employees.length} />;`),
    // (A bounded list fully loaded by design — one record's own parts — passes with a reasoned
    // `eslint-disable-next-line local/server-pickers -- <why>` on the line: violation-dialog.tsx,
    // record-penalty-dialog.tsx.)
  ],
  invalid: [
    // Directly from fetched records.
    fails(`export const a = <SelectField options={employees.map((e) => ({ value: e.id, label: e.nameEn }))} />;`),
    // Through a const, and a const of a const.
    fails(`const opts = employees.map((e) => ({ value: e.id, label: e.nameEn })); export const a = <FilterSelect options={opts} />;`),
    fails(`const rows = employees; const opts = rows.map((e) => ({ value: e.id, label: e.nameEn })); export const a = <Combobox options={opts} />;`),
    // Inside useMemo, spread into a list, or through a helper's argument.
    fails(`export function A() { const opts = useMemo(() => employees.map((e) => ({ value: e.id, label: e.nameEn })), []); return <SelectField options={opts} />; }`),
    fails(`export const a = <SelectField options={[{ value: '', label: 'None' }, ...employees.map((e) => ({ value: e.id, label: e.nameEn }))]} />;`),
    fails(`declare function toOptions(l: readonly unknown[]): { value: string; label: string }[]; export const a = <SelectField options={toOptions(employees)} />;`),
    // A record's part (NamedRef) and a Map's values whose type is a record intersected with more.
    fails(`export const a = <SelectField options={stages.map((s) => ({ value: s.id, label: s.nameEn }))} />;`, 'options', 'NamedRef[]'),
    fails(
      `export const a = <SelectField options={[...actions.values()].map((a) => ({ value: a.id, label: a.nameEn }))} />;`,
      'options',
      'PenaltyActionItem[]',
    ),
    // Groups too, and a hand-made server object holding every record.
    fails(`export const a = <SelectField groups={[{ key: 'g', label: 'G', options: employees.map((e) => ({ value: e.id, label: e.nameEn })) }]} />;`, 'groups'),
    fails(
      `const all = { options: employees.map((e) => ({ value: e.id, label: e.nameEn })), onQueryChange: () => undefined, loading: false }; export const a = <Combobox server={all} />;`,
      'server.options',
    ),
    // Any component passing a picker's options down (the list starts here, not in the picker).
    fails(`declare function ActionSelect(p: { options: unknown }): null; const o = employees.map((e) => ({ value: e.id, label: e.nameEn })); export const a = <ActionSelect options={o} />;`),
    // useMemo with a block body, and with a `function` callback.
    fails(`export function A() { const opts = useMemo(() => { const list = employees; return list.map((e) => ({ value: e.id, label: e.nameEn })); }, []); return <SelectField options={opts} />; }`),
    fails(`export function A() { const opts = useMemo(function () { return employees.map((e) => ({ value: e.id, label: e.nameEn })); }, []); return <SelectField options={opts} />; }`),
    // A Pick of a record is still the record.
    fails(`export const a = <SelectField options={stageRefs.map((s) => ({ value: s.id, label: s.nameEn }))} />;`, 'options', 'Stage[]'),
    // A `let` never reassigned, and a local no-argument helper's return.
    fails(`let opts = employees.map((e) => ({ value: e.id, label: e.nameEn })); export const a = <FilterSelect options={opts} />;`),
    fails(`function build() { return employees.map((e) => ({ value: e.id, label: e.nameEn })); } export const a = <SelectField options={build()} />;`),
    // Object.entries / Object.values of a dictionary of records.
    fails(`export const a = <SelectField options={Object.entries(byId).map(([id, e]) => ({ value: id, label: e.nameEn }))} />;`),
    fails(`export const a = <SelectField options={Object.values(byId).map((e) => ({ value: e.id, label: e.nameEn }))} />;`),
    // The audit log's records.
    fails(`export const a = <FilterSelect options={people.map((p) => ({ value: p.id, label: p.name }))} />;`, 'options', 'AuditActor[]'),
  ],
});
