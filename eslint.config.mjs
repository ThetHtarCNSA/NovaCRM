// ESLint flat config for the whole monorepo.
import js from '@eslint/js';
import prettier from 'eslint-config-prettier';
import nextVitals from 'eslint-config-next/core-web-vitals';
import nextTs from 'eslint-config-next/typescript';
import globals from 'globals';
import tseslint from 'typescript-eslint';

const WEB_FILES = ['apps/web/**/*.{js,jsx,mjs,ts,tsx}'];

/** Restricts Next.js rules to the web app only. */
const scopeToWeb = (configs) => configs.map((config) => ({ ...config, files: WEB_FILES }));

export default tseslint.config(
  {
    ignores: [
      '**/node_modules/**',
      '**/dist/**',
      '**/dist-e2e/**',
      '**/.next/**',
      '**/.next-e2e/**',
      '**/coverage/**',
      'storage/**',
      'storage-e2e/**',
      '**/playwright-report/**',
      '**/test-results/**',
      '**/next-env.d.ts',
    ],
  },

  // Base rules for all TypeScript / JavaScript files.
  js.configs.recommended,
  ...tseslint.configs.recommended,
  {
    languageOptions: {
      globals: { ...globals.node },
    },
    rules: {
      '@typescript-eslint/no-unused-vars': [
        'error',
        { argsIgnorePattern: '^_', varsIgnorePattern: '^_' },
      ],
      '@typescript-eslint/consistent-type-imports': [
        'error',
        { fixStyle: 'inline-type-imports', disallowTypeAnnotations: false },
      ],
      // Never allow dynamic code execution (see CLAUDE.md §6.2).
      'no-eval': 'error',
      'no-implied-eval': 'error',
      'no-new-func': 'error',
    },
  },

  // NestJS relies on runtime class references for dependency injection,
  // so type-only import conversion must not be forced in the API.
  {
    files: ['apps/api/**/*.ts'],
    rules: {
      '@typescript-eslint/consistent-type-imports': 'off',
    },
  },

  // Next.js (web app only).
  ...scopeToWeb(nextVitals),
  ...scopeToWeb(nextTs),
  {
    files: WEB_FILES,
    languageOptions: { globals: { ...globals.browser } },
    settings: { next: { rootDir: 'apps/web/' } },
  },

  // Must be last: turns off rules that conflict with Prettier.
  prettier,
);
