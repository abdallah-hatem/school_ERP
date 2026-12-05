// ESLint 9 flat config — Next.js (App Router) + TypeScript + Tailwind + shadcn/ui
// House config (building-frontends → lint.md). Folder constants adapted to this repo:
// UI kit in src/shared/components/ui, API layer in src/lib, modules in src/modules/<name>
// (CLAUDE.md overrides 2 and 4; docs/ARCHITECTURE.md → Frontend).
import { defineConfig, globalIgnores } from "eslint/config";
import nextVitals from "eslint-config-next/core-web-vitals";
import nextTs from "eslint-config-next/typescript";
import tseslint from "typescript-eslint";
import i18next from "eslint-plugin-i18next";
import boundaries from "eslint-plugin-boundaries";
import prettier from "eslint-config-prettier/flat";
import { i18nLiteralOptions, localPlugin } from "../../tooling/eslint/frontend-rules.mjs";

// ---------------------------------------------------------------------------
// Shared file globs
// ---------------------------------------------------------------------------
const SOURCE = ["app/**/*.{ts,tsx,js,jsx}", "src/**/*.{ts,tsx,js,jsx}"];
const TS = ["**/*.{ts,tsx,mts,cts}"];
const TESTS = [
  "**/*.{test,spec}.{ts,tsx,js,jsx}",
  "**/__tests__/**",
  "e2e/**",
  "tests/**",
];
const CONFIGS = ["*.config.{js,mjs,cjs,ts,mts}", "**/*.config.{js,mjs,cjs,ts,mts}"];
const UI_KIT = ["src/shared/components/ui/**"];
// The transport (src/lib) plus each module's "use server" endpoints file.
const API_LAYER = ["src/lib/**", "src/modules/*/apis.ts"];

// ---------------------------------------------------------------------------
// The frontend rule guards (local/*) and the i18n options, shared with the other frontend app:
// tooling/eslint/frontend-rules.mjs. Each is named in docs/CONVENTIONS.md → Frontend rules.
// ---------------------------------------------------------------------------
/** The names a translator is bound to here (their first argument is a key). */
const TRANSLATORS = ["t"];
/** Translators bound to a namespace: their argument is the rest of a key (`tb('bold')`). */
const SCOPED_TRANSLATORS = ["tb", "tc"];
const I18N_LITERAL_OPTIONS = i18nLiteralOptions({ extraCallees: SCOPED_TRANSLATORS });

// Rule 6 — native controls (outside src/shared/components/ui/)
const NATIVE_INPUT_TYPES = {
  checkbox: "<Checkbox> (@/shared/components/ui/checkbox)",
  radio: "<RadioGroup>/<RadioGroupItem> (@/shared/components/ui/radio-group)",
  date: "<DatePicker> built on <Calendar> + <Popover> (@/shared/components/ui/calendar)",
  "datetime-local": "<DatePicker> + time field built on <Calendar> (@/shared/components/ui/calendar)",
  time: "a time picker built on shadcn <Input>/<Select> (@/shared/components/ui)",
  file: "a file-upload component built on shadcn <Button>/<Input> (@/shared/components/ui)",
  range: "<Slider> (@/shared/components/ui/slider)",
  color: "a colour picker built on shadcn <Popover> (@/shared/components/ui/popover)",
};
const nativeControlSelectors = [
  {
    selector: "JSXOpeningElement[name.name='select']",
    message: "Native <select> is banned. Use shadcn <Select> (@/shared/components/ui/select).",
  },
  {
    selector: "JSXOpeningElement[name.name='progress']",
    message: "Native <progress> is banned. Use shadcn <Progress> (@/shared/components/ui/progress).",
  },
  {
    selector: "JSXOpeningElement[name.name='details']",
    message: "Native <details> is banned. Use shadcn <Collapsible> or <Accordion> (@/shared/components/ui/collapsible).",
  },
  ...Object.entries(NATIVE_INPUT_TYPES).map(([type, replacement]) => ({
    selector: `JSXOpeningElement[name.name='input'] > JSXAttribute[name.name='type'][value.value='${type}']`,
    message: `Native <input type="${type}"> is banned. Use shadcn ${replacement}.`,
  })),
];

export default defineConfig([
  globalIgnores([".next/**", "out/**", "build/**", "node_modules/**", "next-env.d.ts", "coverage/**"]),

  // 1. Next.js core-web-vitals + typescript (native flat configs in eslint-config-next >= 16)
  ...nextVitals,
  ...nextTs,

  // 2. typescript-eslint with type information — only the listed type-aware rules
  {
    files: TS,
    languageOptions: {
      parser: tseslint.parser,
      parserOptions: {
        projectService: true,
        tsconfigRootDir: import.meta.dirname,
      },
    },
    plugins: { "@typescript-eslint": tseslint.plugin },
    rules: {
      "@typescript-eslint/no-floating-promises": "error",
      "@typescript-eslint/no-misused-promises": "error",
      "@typescript-eslint/no-explicit-any": "error",
    },
  },

  // 3. No hard-coded user-facing text in JSX (app/ + src/, not tests/config): the text between
  //    tags, any string inside a JSX expression, and the attributes people read or hear
  //    (I18N_ATTRIBUTES — placeholder, aria-label, title, alt, label props…). Toast text is
  //    covered by the toast rule (toasts come from handleResponse, which takes translated text).
  {
    files: SOURCE,
    ignores: [...TESTS, ...CONFIGS],
    plugins: { i18next },
    rules: { "i18next/no-literal-string": ["error", I18N_LITERAL_OPTIONS] },
  },

  // 4. Physical direction (class strings and inline styles; everywhere in app/ + src/, including
  //    the UI kit). CSS files: src/test/design-rules.guard.test.ts.
  // 5. Raw colours (hex, colour functions, named colours, the palette, SVG colour attributes) —
  //    the UI kit too: it has none, so it needs no exemption (rules audit U1, 2026-12-05).
  {
    files: SOURCE,
    plugins: { local: localPlugin },
    rules: {
      "local/no-physical-direction": "error",
      "local/no-raw-colors": "error",
      "local/no-raw-svg-colors": "error",
    },
  },
  // Drawn art keeps fixed colours only inside an <svg data-illustration="<why>">.

  // 6. Native form controls (outside src/shared/components/ui/)
  {
    files: SOURCE,
    ignores: UI_KIT,
    rules: { "no-restricted-syntax": ["error", ...nativeControlSelectors] },
  },

  // 7. fetch() only in the API layer (src/lib/)
  {
    files: SOURCE,
    ignores: API_LAYER,
    rules: {
      "no-restricted-globals": [
        "error",
        { name: "fetch", message: "Don't call fetch() directly. Go through the API layer in src/lib/." },
      ],
      "no-restricted-properties": [
        "error",
        { object: "window", property: "fetch", message: "Don't call fetch() directly. Go through the API layer in src/lib/." },
        { object: "globalThis", property: "fetch", message: "Don't call fetch() directly. Go through the API layer in src/lib/." },
        { object: "self", property: "fetch", message: "Don't call fetch() directly. Go through the API layer in src/lib/." },
      ],
    },
  },

  // 8. Module boundaries (docs/ARCHITECTURE.md → Frontend rules): src/modules/<a> imports
  //    src/modules/<b> only through its index.ts; core/ and shared/ never import modules/.
  //    The last matching policy decides.
  {
    files: ["src/**/*.{ts,tsx,js,jsx}"],
    plugins: { boundaries },
    settings: {
      "import/resolver": {
        typescript: { alwaysTryTypes: true, project: "./tsconfig.json" },
      },
      "boundaries/elements": [
        { type: "module", pattern: "src/modules/*", capture: ["moduleName"] },
        { type: "core", pattern: "src/core/*" },
        { type: "core", pattern: "src/core" },
        { type: "shared", pattern: "src/shared/*" },
        { type: "shared", pattern: "src/shared" },
      ],
      "boundaries/files": [{ category: "front-door", pattern: "src/modules/*/index.{ts,tsx}" }],
    },
    rules: {
      "boundaries/dependencies": [
        "error",
        {
          default: "allow",
          policies: [
            {
              from: { element: { type: "module" } },
              disallow: {
                to: {
                  element: {
                    type: "module",
                    captured: { moduleName: "!{{ from.element.captured.moduleName }}" },
                  },
                },
              },
              message:
                "Module '{{from.element.captured.moduleName}}' may import module '{{to.element.captured.moduleName}}' only through its index.ts. Move shared code to src/shared, or compose modules in app/.",
            },
            {
              from: { element: { type: "module" } },
              allow: { to: { element: { type: "module" }, file: { categories: "front-door" } } },
            },
            {
              from: { element: { types: ["core", "shared"] } },
              disallow: { to: { element: { type: "module" } } },
              message: "src/core and src/shared must never import src/modules.",
            },
          ],
        },
      ],
    },
  },

  // 10. Frontend rule guards (rules audit, 2026-12-05). Each is named in docs/CONVENTIONS.md →
  //     Frontend rules, next to its rule. An exception is an eslint-disable with its reason.
  {
    files: SOURCE,
    ignores: [...TESTS, ...CONFIGS],
    plugins: { local: localPlugin },
    rules: {
      // U2 light theme only
      "local/no-dark-variant": "error",
      // U13 every scroll container is scrollbar-clean
      "local/scrollbar-clean": "error",
    },
  },
  // I2 text people read comes from t(): through consts, object options (table headers, callApi's
  // toasts, labels) and translator calls (a key, never English)
  {
    files: SOURCE,
    ignores: [...TESTS, ...CONFIGS, "src/**/test/**"],
    plugins: { local: localPlugin },
    rules: { "local/ui-text": ["error", { translators: TRANSLATORS, scopedTranslators: SCOPED_TRANSLATORS }] },
  },
  // D37/M3 no filtering, sorting, paging or totalling of API records in the browser (type-aware:
  // arrays of the types in packages/shared/src/types)
  {
    files: ["src/**/*.{ts,tsx}"],
    // test fixtures stand in for the API
    ignores: [...TESTS, "src/**/test/**"],
    plugins: { local: localPlugin },
    // D38 pickers over records search on the server (a fixed `options` list of records fails)
    rules: { "local/no-client-list-work": "error", "local/server-pickers": "error" },
  },
  // U27 12-hour times, through the shared formatter
  {
    files: SOURCE,
    ignores: [...TESTS, ...CONFIGS, "src/shared/lib/format.ts"],
    plugins: { local: localPlugin },
    rules: { "local/no-24-hour-time": "error" },
  },
  // U5 tables through DataTable
  {
    files: SOURCE,
    ignores: [...TESTS, "src/shared/components/data-table/**"],
    plugins: { local: localPlugin },
    rules: { "local/no-raw-table": "error" },
  },
  // U6 search boxes through SearchInput / PickerSearch
  {
    files: SOURCE,
    ignores: [...TESTS, "src/shared/components/form/filter-controls.tsx", "src/shared/components/ui/picker-search.tsx"],
    plugins: { local: localPlugin },
    rules: { "local/no-raw-search-input": "error" },
  },
  // U32 toasts come from handleResponse (callApi's successMessage / errorMessage), not components
  {
    files: SOURCE,
    ignores: [...TESTS, "src/lib/handleResponse.ts", "src/shared/components/ui/toaster.tsx"],
    rules: {
      "no-restricted-imports": [
        "error",
        {
          paths: [
            {
              name: "sonner",
              importNames: ["toast"],
              message:
                "Components don't call toast.* — handleResponse does. Pass callApi's successMessage / errorMessage (translated).",
            },
          ],
        },
      ],
    },
  },
  // U11 smoke specs open a fixed month with data, never "this month"
  {
    files: ["e2e/**/*.ts"],
    plugins: { local: localPlugin },
    rules: { "local/e2e-explicit-month": "error" },
  },
  // P21 every eslint-disable says why
  {
    files: ["**/*.{ts,tsx,js,jsx,mjs,cjs}"],
    plugins: { local: localPlugin },
    rules: { "local/require-disable-reason": "error" },
  },

  // 9. Prettier last — turns off stylistic rules that conflict with Prettier
  prettier,
]);
