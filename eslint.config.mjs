// @ts-check
import js from '@eslint/js';
import tseslint from 'typescript-eslint';

export default tseslint.config(
  // ─────────────────────────────────────────────────────────────
  // Files and folders ESLint should never touch
  // ─────────────────────────────────────────────────────────────
  {
    ignores: [
      '**/node_modules/**',
      '**/dist/**',
      '**/build/**',
      '**/.next/**',
      '**/out/**',
      '**/coverage/**',
      '**/.turbo/**',
      '**/.cache/**',
      '**/.expo/**',
      '**/web-build/**',
      '**/*.config.js',
      '**/*.config.mjs',
      '**/*.config.cjs',
      '**/*.config.ts',
      '**/next-env.d.ts',
      '**/scripts/generated/**',
    ],
  },

  // ─────────────────────────────────────────────────────────────
  // ESLint's own recommended JavaScript rules
  // ─────────────────────────────────────────────────────────────
  js.configs.recommended,

  // ─────────────────────────────────────────────────────────────
  // TypeScript-aware rules (non-type-checked variant for now)
  // ─────────────────────────────────────────────────────────────
  ...tseslint.configs.recommended,
  ...tseslint.configs.stylistic,

  // ─────────────────────────────────────────────────────────────
  // Custom rules applied to every TypeScript file in the repo
  // ─────────────────────────────────────────────────────────────
  {
    files: ['**/*.ts', '**/*.tsx'],
    rules: {
      // Enforce `import type { Foo }` for type-only imports.
      // This matters because Next.js and esbuild do single-file
      // transpilation — a type-only import that isn't marked as
      // such becomes a real runtime import, which can pull in
      // server-only code into the browser bundle.
      '@typescript-eslint/consistent-type-imports': [
        'error',
        { prefer: 'type-imports', fixStyle: 'inline-type-imports' },
      ],

      // Unused variables are errors — but names starting with
      // `_` are exempt. That's the universal convention for
      // "I know this parameter is here, but I intentionally
      // don't use it." Needed constantly in Express middleware
      // signatures where the error parameter is required.
      '@typescript-eslint/no-unused-vars': [
        'error',
        {
          argsIgnorePattern: '^_',
          varsIgnorePattern: '^_',
          caughtErrorsIgnorePattern: '^_',
          destructuredArrayIgnorePattern: '^_',
        },
      ],

      // `any` is allowed but flagged. In a strict TS project
      // you shouldn't reach for it, but banning it outright
      // makes third-party interop painful. Warn is the right
      // middle ground — it shows up in your editor, not CI.
      '@typescript-eslint/no-explicit-any': 'warn',

      // Ban `var`. There is no reason to use it in 2026.
      'no-var': 'error',

      // Enforce `const` when a variable is never reassigned.
      'prefer-const': 'error',

      // Always use `===` and `!==`, except when comparing to
      // `null` (which is idiomatic — it catches both null and
      // undefined in one check).
      eqeqeq: ['error', 'always', { null: 'ignore' }],

      // Braces required on every if/for/while block, even for
      // one-liners. Prevents the classic "I added a line and
      // forgot to wrap it in braces" bug.
      curly: ['error', 'all'],

      // console.log is banned in production code, but
      // console.warn and console.error are allowed because
      // they're the fallback logger and useful in error paths.
      // Our real logger will be pino (Phase 1).
      'no-console': ['warn', { allow: ['warn', 'error'] }],

      // Left-in debugger statements are almost always a mistake.
      'no-debugger': 'error',

      // Warn on leftover `TODO` and `FIXME` comments so we
      // notice them in code review — but don't block CI on
      // them, because sometimes they're intentional markers.
      'no-warning-comments': [
        'warn',
        { terms: ['todo', 'fixme', 'hack'], location: 'anywhere' },
      ],
    },
  },

  // ─────────────────────────────────────────────────────────────
  // Test files — relax rules that get in the way of writing tests
  // ─────────────────────────────────────────────────────────────
  {
    files: [
      '**/*.spec.ts',
      '**/*.test.ts',
      '**/*.spec.tsx',
      '**/*.test.tsx',
      '**/tests/**/*.ts',
      '**/tests/**/*.tsx',
    ],
    rules: {
      '@typescript-eslint/no-explicit-any': 'off',
      'no-console': 'off',
      'no-warning-comments': 'off',
    },
  },
);