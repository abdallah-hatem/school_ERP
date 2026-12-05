# Plan — server-side pickers guard (D38) (2026-12-06)

## Spec

No business spec: an engineering rule. `docs/CONVENTIONS.md` → Lists (owner, 2026-11-21: no list is
searched in the browser) and `docs/RULES.md` D38 ("Not enforced" until now). Reviews missed a picker
that loaded every record twice (#146, #171), so the rule gets a guard, not only review. No change
to `docs/BUSINESS_LOGIC.md`.

## Scope / out of scope

In: (1) each shared picker (`Combobox`, `SelectField`, `FilterSelect`) states where its options come
from — `server` (`useServerOptions`) **or** a fixed `options` / `groups` list, never both
(`PickerSource`, a discriminated union); (2) a type-aware lint rule `local/server-pickers` that fails a
fixed list built from the API's record types; (3) every picker in `apps/web` and `apps/website`
audited and, where it loads records into the browser, moved to the server source or given a reasoned
disable; (4) docs.

Out: the bespoke pickers (`EmployeePicker`, the activity person picker, `RoleChecklist`) keep their
own components — they already ask the API as the person types; folding them into `Combobox` is a
separate refactor. The violation picker in Record penalty searches on the server without paging (the
whole catalogue answers one search); paging grouped results is left as is.

## Design

None — no screen changes. The pickers look and behave as before.

## Tasks

| # | Task | Class | Depends on |
|---|---|---|---|
| T1 | `PickerSource` union in `ui/combobox.tsx`; `SelectField` / `FilterSelect` take it; internal callers pass one source | surface | — |
| T2 | `local/server-pickers` in `tooling/eslint/frontend-rules.mjs` (shares the record-type helper with `no-client-list-work`), wired in both apps | surface | — |
| T3 | Audit every picker; migrate or disable with a reason | surface | T2 |
| T4 | RuleTester spec and a type test for the union | surface | T1, T2 |
| T5 | CONVENTIONS → Lists and the frontend rules table; RULES.md D38 → Enforced and the counts | surface | T2 |

## Edge cases

- Options from records through a `const`, a `const` of a `const`, `useMemo`, a spread, a helper's
  argument, `[...map.values()]`, an intersection type (`Ref & { isActive }`) → fail.
- A hand-made `server={{ options: records.map(…) }}` → fail.
- A component that passes `options` down (the list starts there) → fail at that component.
- Enums, months, literal lists, one record taken from a list (`find`, `[0]`), a count → pass.
- Both `server` and `options` on one picker, or neither → type error.
- Bounded lists fully loaded by design → reasoned per-line disable (below).

## Time walk

Not needed — no record moves through time; a lint rule and types.

## Blind scenarios

Not needed — no business rule or money.

## Permissions and scope

Not needed — no endpoint added or changed. Every picker already calls an existing, permissioned
search endpoint.

## Audit

Not needed — no write endpoint.

## Notifications

None.

## i18n / RTL

No new strings. The pickers' empty, loading and "no matches" texts are unchanged in both languages.

## Errors and monitoring

Not needed — no new refusals, background work or integration.

## Screens and loading states

No new or changed routes. Screenshots of the shared pickers (EN desktop 1440, AR phone 390), open
with results and with "no matches", confirm nothing changed.

## Tests

- `apps/web/src/test/server-pickers.rule.test.ts` — RuleTester, type-aware (fails and passes).
- `apps/web/src/shared/components/ui/combobox.test.tsx` — `@ts-expect-error` on both sources and on
  neither (typecheck fails if either compiles).
- Existing picker tests (`combobox.test.tsx`, `select-search.test.tsx`) unchanged in behaviour.
- CI only on the owner's machine (CONVENTIONS → Where tests run).

## Review

The independent cold review before merge; Abdallah approves (shared code: `tooling/`, `shared/`).

## Log entry

D38 is enforced: shared pickers take `server` or a fixed `options` list, never both (`PickerSource`),
and lint `local/server-pickers` fails a fixed list built from API record types. Every picker was
audited: all record pickers already searched on the server; two bounded lists keep a reasoned
disable (an employee's own stages, the regulation's penalty actions).
