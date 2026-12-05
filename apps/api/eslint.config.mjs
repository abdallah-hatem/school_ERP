// @ts-check
// House lint config (building-backends → lint.md), with the module folders pointed at
// src/modules/ and src/core/ (CLAUDE.md override 1) and the module-order rules from
// docs/ARCHITECTURE.md → Enforcing the module rules. dependency-cruiser checks the same rules.
import js from '@eslint/js';
import boundaries from 'eslint-plugin-boundaries';
import prettier from 'eslint-config-prettier';
import globals from 'globals';
import tseslint from 'typescript-eslint';
import { localPlugin as sharedRules } from '../../tooling/eslint/frontend-rules.mjs';
import noDetachedPromise from './eslint-rules/no-detached-promise.js';
import noStrayScheduling from './eslint-rules/no-stray-scheduling.js';
import noStrayTimers from './eslint-rules/no-stray-timers.js';
import noSwallowedErrors from './eslint-rules/no-swallowed-errors.js';
import noVoidPromise from './eslint-rules/no-void-promise.js';

/*
 * Several core rules (no-restricted-imports, no-restricted-properties,
 * no-restricted-syntax) REPLACE their options when a later block matches the
 * same file — they do not merge. So each zone below composes its full option
 * list from these shared pieces instead of relying on inheritance.
 */

/*
 * Every eslint-disable, inline `eslint rule: off` override and `@ts-ignore` / `@ts-expect-error` says why
 * (rules audit P21, 2026-12-05): `// eslint-disable-next-line <rule> -- <reason>`, a reason of at
 * least three words. The one rule in tooling/eslint/frontend-rules.mjs, shared with both web apps.
 */
/**
 * One `local` plugin for every block (ESLint refuses two different plugin objects under one name):
 * the API's own rules (eslint-rules/) and the shared disable-reason rule.
 */
const localPlugin = {
  meta: { name: 'local' },
  rules: {
    'no-swallowed-errors': noSwallowedErrors,
    'no-stray-timers': noStrayTimers,
    'no-stray-scheduling': noStrayScheduling,
    'no-void-promise': noVoidPromise,
    'no-detached-promise': noDetachedPromise,
    'require-disable-reason': sharedRules.rules['require-disable-reason'],
  },
};

const MSG_PRISMA_VALUE =
  "Value imports from @prisma/client belong only in repositories (src/modules/**/repositories, src/core/**/repositories, src/common/repositories) or src/database. Use `import type { ... } from '@prisma/client'` elsewhere and go through a repository for data access.";

const MSG_CONTROLLER_PRISMA =
  'Controllers must not import @prisma/client (not even types). Controllers delegate to services; return what the service returns and let it own persistence types.';

const MSG_CONTROLLER_DB =
  'Controllers must not import DatabaseService or anything under database/. Controllers delegate to services; services use repositories for data access.';

const MSG_SERVICE_DB =
  'Only repositories query the database (docs/ARCHITECTURE.md §3): no DatabaseService and no `txHost.tx` here. Add a repository method and call it; a service may still open a transaction (txHost.withTransaction) or use AfterCommit.';

const MSG_PROCESS_ENV =
  'Do not read process.env outside src/config. Inject ConfigService (backed by src/config/configuration.ts) instead.';

const MSG_RAW_UNSAFE =
  'Unsafe raw SQL is banned: string-built queries are an injection risk. Use $queryRaw / $executeRaw with a tagged template (Prisma.sql) so values are parameterised.';

/** D9: DatabaseService is a repository's (and database/'s) dependency only. */
const serviceDbPattern = { group: ['**/database/database.service', '**/database.service'], message: MSG_SERVICE_DB };

/** D9: the transaction host's client is the repositories' — every way of reaching it outside one. */
const serviceDbSyntax = [
  // this.txHost.tx / txHost.tx
  "MemberExpression[property.name='tx'][object.property.name='txHost']",
  "MemberExpression[property.name='tx'][object.name='txHost']",
  // const { tx } = this.txHost / = txHost
  "VariableDeclarator[init.property.name='txHost'] > ObjectPattern > Property[key.name='tx']",
  "VariableDeclarator[init.name='txHost'] > ObjectPattern > Property[key.name='tx']",
  // A repository's `get db()` (the client of the current transaction), copied into a service.
  "MethodDefinition[kind='get'][key.name='db']",
].map((selector) => ({ selector, message: MSG_SERVICE_DB }));

const prismaValueImportBan = {
  name: '@prisma/client',
  allowTypeImports: true,
  message: MSG_PRISMA_VALUE,
};

const processEnvImportBans = ['process', 'node:process'].map((name) => ({
  name,
  importNames: ['env'],
  message: MSG_PROCESS_ENV,
}));

const rawUnsafeBans = ['$queryRawUnsafe', '$executeRawUnsafe'].map((property) => ({
  property,
  message: MSG_RAW_UNSAFE,
}));

const processEnvPropertyBan = {
  object: 'process',
  property: 'env',
  message: MSG_PROCESS_ENV,
};

/** Zones where a value import of @prisma/client is legitimate. */
const PRISMA_ZONES = [
  'src/modules/**/repositories/**/*.ts',
  'src/core/**/repositories/**/*.ts',
  'src/database/**/*.ts',
  'src/common/repositories/**/*.ts',
  // The exception filter maps Prisma error classes (instanceof) to the envelope.
  'src/common/filters/**/*.ts',
  'prisma/**/*.ts',
];

/** Zones where process.env is legitimate. */
const ENV_ZONES = [
  'src/config/**/*.ts',
  'prisma.config.ts',
  'prisma/**/*.ts',
  'test/**/setup*.ts',
  'test/**/*.setup.ts',
];

export default tseslint.config(
  {
    ignores: ['dist/**', 'coverage/**', 'node_modules/**', 'generated/**'],
  },

  js.configs.recommended,

  // ---------------------------------------------------------------- 1. TS
  {
    files: ['**/*.ts'],
    extends: [tseslint.configs.recommended],
    languageOptions: {
      globals: { ...globals.node },
      parserOptions: {
        projectService: true,
        tsconfigRootDir: import.meta.dirname,
      },
    },
    rules: {
      '@typescript-eslint/no-floating-promises': 'error',
      '@typescript-eslint/no-misused-promises': 'error',
      '@typescript-eslint/no-explicit-any': 'error',
      // Type-checked rules that are clean on idiomatic Nest + Prisma code:
      '@typescript-eslint/await-thenable': 'error',
      '@typescript-eslint/require-await': 'error',
      '@typescript-eslint/no-unnecessary-type-assertion': 'error',
      '@typescript-eslint/only-throw-error': 'error',
      '@typescript-eslint/prefer-promise-reject-errors': 'error',
      // Nest injects by constructor-parameter type; keep class imports as values.
      '@typescript-eslint/consistent-type-imports': 'off',
      '@typescript-eslint/no-unused-vars': [
        'error',
        { argsIgnorePattern: '^_', varsIgnorePattern: '^_' },
      ],

      // 3. + 4. (default zone)
      '@typescript-eslint/no-restricted-imports': [
        'error',
        { paths: [prismaValueImportBan, ...processEnvImportBans] },
      ],
      // 4. + 5. (default zone)
      'no-restricted-properties': ['error', processEnvPropertyBan, ...rawUnsafeBans],
    },
  },

  // ------------------- 1b. Data access only in repositories (D9; docs/ARCHITECTURE.md §3)
  // Outside repositories, database/ and controllers (which have their own, stricter zone): no
  // DatabaseService, and no queries through the transaction host's client (`txHost.tx.<model>`).
  // A service may still open a transaction (`txHost.withTransaction`) or use `AfterCommit`.
  {
    files: ['src/**/*.ts'],
    ignores: [
      'src/database/**',
      'src/**/repositories/**',
      'src/**/*.repository.ts',
      'src/**/*.controller.ts',
      'src/**/*.spec.ts',
      'src/common/testing/**',
    ],
    rules: {
      '@typescript-eslint/no-restricted-imports': [
        'error',
        {
          paths: [prismaValueImportBan, ...processEnvImportBans],
          patterns: [serviceDbPattern],
        },
      ],
      'no-restricted-syntax': ['error', ...serviceDbSyntax],
    },
  },

  // Plain JS (this config file etc.) — no type info.
  {
    files: ['**/*.{js,mjs,cjs}'],
    languageOptions: { globals: { ...globals.node } },
  },

  // ------------------------------------- 3. Prisma value imports allowed here
  {
    files: PRISMA_ZONES,
    rules: {
      '@typescript-eslint/no-restricted-imports': ['error', { paths: [...processEnvImportBans] }],
    },
  },

  // ----------------------------------------------- 4. process.env allowed here
  {
    files: ENV_ZONES,
    rules: {
      '@typescript-eslint/no-restricted-imports': ['error', { paths: [prismaValueImportBan] }],
      'no-restricted-properties': ['error', ...rawUnsafeBans],
    },
  },
  // 3./4. replace the import rule's options, so the zones outside repositories and database/ get
  // D9's DatabaseService ban back: the exception filter may import Prisma's error classes, config
  // may read process.env — neither may query.
  {
    files: ['src/common/filters/**/*.ts'],
    rules: {
      '@typescript-eslint/no-restricted-imports': ['error', { paths: [...processEnvImportBans], patterns: [serviceDbPattern] }],
    },
  },
  {
    files: ['src/config/**/*.ts'],
    rules: {
      '@typescript-eslint/no-restricted-imports': ['error', { paths: [prismaValueImportBan], patterns: [serviceDbPattern] }],
    },
  },
  // prisma/ (seed scripts) may do both.
  {
    files: ['prisma/**/*.ts'],
    rules: {
      '@typescript-eslint/no-restricted-imports': 'off',
      'no-restricted-properties': ['error', ...rawUnsafeBans],
    },
  },

  // --------------------------------------------------------- 2. Controllers
  {
    files: ['**/*.controller.ts'],
    rules: {
      '@typescript-eslint/no-restricted-imports': [
        'error',
        {
          paths: [{ name: '@prisma/client', message: MSG_CONTROLLER_PRISMA }, ...processEnvImportBans],
          patterns: [
            {
              group: ['**/database', '**/database/**', '@/database', '@/database/**'],
              message: MSG_CONTROLLER_DB,
            },
          ],
        },
      ],
      'no-restricted-syntax': [
        'error',
        {
          selector: 'Decorator > CallExpression[callee.name=/^(Res|Response)$/]',
          message:
            'Do not inject the raw response with @Res()/@Response() in controllers. Controllers delegate to services and return values; throw HttpExceptions (NotFoundException, BadRequestException, ...) for error statuses and use @HttpCode() for success codes.',
        },
        {
          selector:
            "CallExpression[callee.type='MemberExpression'][callee.property.name=/^(status|sendStatus)$/]",
          message:
            'Do not set status codes on the response object in controllers. Throw HttpExceptions for errors and use @HttpCode() for success codes; controllers delegate to services.',
        },
      ],
    },
  },

  // ------------------------------------------------------------- 6. console
  {
    files: ['src/**/*.ts'],
    rules: {
      'no-console': ['error'],
    },
  },
  {
    files: ['test/**', 'scripts/**', 'prisma/**'],
    rules: { 'no-console': 'off' },
  },

  // ------------------------------------------- 6b. Errors are never swallowed (D30)
  // A catch re-throws, reports (reportError) or says `// not reported: <reason>` (CONVENTIONS → Errors).
  {
    files: ['src/**/*.ts'],
    ignores: ['src/**/*.spec.ts', 'src/common/testing/**'],
    plugins: { local: localPlugin },
    rules: { 'local/no-swallowed-errors': 'error' },
  },

  // ------------- 6c. Background work only through the job runner or the outbox (D17)
  // No bare timers, no scheduler or queue package and no discarded promise chain (`p.catch(…);`)
  // outside the jobs module (CONVENTIONS → Errors). A timeout that only stops a wait, or a chain a
  // callback API can't return, says so with a reasoned disable comment.
  {
    files: ['src/**/*.ts'],
    ignores: ['src/**/*.spec.ts', 'src/common/testing/**', 'src/core/jobs/**'],
    plugins: { local: localPlugin },
    rules: {
      'local/no-stray-timers': 'error',
      'local/no-stray-scheduling': 'error',
      'local/no-detached-promise': 'error',
    },
  },
  // `void promise` would dodge no-floating-promises: banned everywhere the floating rule runs.
  {
    files: ['**/*.ts'],
    plugins: { local: localPlugin },
    rules: { 'local/no-void-promise': 'error' },
  },

  // ------------------------ 7. Module walls (repositories, front doors, order)
  {
    files: ['src/**/*.ts'],
    plugins: { boundaries },
    settings: {
      'import/resolver': {
        typescript: { alwaysTryTypes: true, project: './tsconfig.json' },
        node: true,
      },
      // Elements are folders: one per business module (src/modules/<name>, src/core/<name>).
      'boundaries/elements': [
        { type: 'module', pattern: 'src/modules/*', capture: ['module'] },
        { type: 'core', pattern: 'src/core/*', capture: ['module'] },
        // src/core/core.module.ts and src/core/index.ts (the core root).
        { type: 'core-root', pattern: 'src/core' },
        { type: 'common', pattern: 'src/common/*' },
        { type: 'common', pattern: 'src/common' },
      ],
      // A module's front door is its index.ts.
      'boundaries/files': [
        { category: 'front-door', pattern: 'src/modules/*/index.ts' },
        { category: 'front-door', pattern: 'src/core/*/index.ts' },
      ],
    },
    rules: {
      // The last matching policy decides.
      'boundaries/dependencies': [
        'error',
        {
          default: 'allow',
          policies: [
            {
              // Another module's internals — services, repositories, domain — are off limits…
              from: { element: { types: ['module', 'core'] } },
              disallow: {
                to: {
                  element: {
                    types: ['module', 'core'],
                    captured: { module: '!{{ from.element.captured.module }}' },
                  },
                },
              },
              message:
                "'{{from.element.captured.module}}' may import '{{to.element.captured.module}}' only through its index.ts (exported services), never its internals or repositories.",
            },
            {
              // …except through its index.ts.
              from: { element: { types: ['module', 'core'] } },
              allow: {
                to: {
                  element: { types: ['module', 'core'] },
                  file: { categories: 'front-door' },
                },
              },
            },
            {
              // core never depends on modules (module order: core ← hr ← …).
              from: { element: { types: ['core', 'core-root'] } },
              disallow: { to: { element: { type: 'module' } } },
              message: 'core/ must never import modules/. Emit an event and let the module react.',
            },
            {
              // Module order: hr ← recruitment (recruitment calls HR's EmployeesService, never the reverse).
              from: { element: { type: 'module', captured: { module: 'hr' } } },
              disallow: { to: { element: { type: 'module', captured: { module: 'recruitment' } } } },
              message: 'hr sits below recruitment and must never import it. Emit an event and let recruitment react.',
            },
            {
              // common is technical: it knows neither core nor modules.
              from: { element: { type: 'common' } },
              disallow: { to: { element: { types: ['core', 'core-root', 'module'] } } },
              message: 'common/ is technical and must not import core/ or modules/.',
            },
          ],
        },
      ],
    },
  },

  // Every eslint-disable says why (P21).
  {
    files: ['**/*.{ts,js,mjs,cjs}'],
    plugins: { local: localPlugin },
    rules: { 'local/require-disable-reason': 'error' },
  },

  // 8. Must be last: turns off stylistic rules that fight Prettier.
  prettier,
);
