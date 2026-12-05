// @ts-check
import js from '@eslint/js';
import prettier from 'eslint-config-prettier';
import globals from 'globals';
import tseslint from 'typescript-eslint';

/*
 * packages/shared is plain TypeScript used by both apps. It must import no framework:
 * no NestJS, React, Next.js or Prisma (docs/ARCHITECTURE.md → Enforcing the module rules).
 * dependency-cruiser checks the same rule in CI.
 */
const FRAMEWORK_BAN =
  'packages/shared imports no framework (NestJS, React, Next.js, Prisma). Keep it plain TypeScript.';

/*
 * Every eslint-disable says why (rules audit P21, 2026-12-05):
 * `// eslint-disable-next-line <rule> -- <reason>`. The same rule as apps/web's `local/require-disable-reason`.
 */
const disableReasonPlugin = {
  meta: { name: 'local' },
  rules: {
    'require-disable-reason': {
      meta: {
        type: 'problem',
        docs: { description: 'Every eslint-disable comment says why.' },
        messages: { bare: "This eslint-disable has no reason. Add one after ' -- ' (e.g. `// eslint-disable-next-line rule -- why`)." },
        schema: [],
      },
      create(context) {
        return {
          Program() {
            for (const comment of context.sourceCode.getAllComments()) {
              const text = comment.value.trim();
              if (/^eslint-disable(?:-next-line|-line)?(?:\s|$)/.test(text) && !/\s--\s*\S/.test(text)) {
                context.report({ loc: comment.loc, messageId: 'bare' });
              }
            }
          },
        };
      },
    },
  },
};

export default tseslint.config(
  { ignores: ['dist/**', 'coverage/**', 'node_modules/**'] },
  js.configs.recommended,
  {
    files: ['**/*.ts'],
    extends: [tseslint.configs.recommended],
    languageOptions: {
      globals: { ...globals.node },
      parserOptions: { projectService: true, tsconfigRootDir: import.meta.dirname },
    },
    rules: {
      '@typescript-eslint/no-floating-promises': 'error',
      '@typescript-eslint/no-misused-promises': 'error',
      '@typescript-eslint/no-explicit-any': 'error',
      '@typescript-eslint/no-unused-vars': [
        'error',
        { argsIgnorePattern: '^_', varsIgnorePattern: '^_' },
      ],
      'no-console': 'error',
      '@typescript-eslint/no-restricted-imports': [
        'error',
        {
          patterns: [
            {
              group: ['@nestjs/*', 'react', 'react/*', 'react-dom', 'react-dom/*', 'next', 'next/*', '@prisma/*', 'prisma'],
              message: FRAMEWORK_BAN,
            },
          ],
        },
      ],
    },
  },
  { files: ['**/*.{js,mjs,cjs}'], languageOptions: { globals: { ...globals.node } } },
  // Every eslint-disable says why (P21).
  {
    files: ['**/*.{ts,js,mjs,cjs}'],
    plugins: { local: disableReasonPlugin },
    rules: { 'local/require-disable-reason': 'error' },
  },

  prettier,
);
