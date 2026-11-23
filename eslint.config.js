import js from '@eslint/js';
import tseslint from 'typescript-eslint';

export default tseslint.config(
  { ignores: ['**/node_modules/**', '**/dist/**', '**/.next/**', 'apps/**', 'data/**'] },
  js.configs.recommended,
  ...tseslint.configs.recommended,
  {
    files: ['servers/**/*.ts'],
    rules: {
      // stdout belongs to the MCP protocol. Use the logger (stderr).
      'no-console': ['error', { allow: ['error', 'warn'] }],
      'no-restricted-properties': [
        'error',
        { object: 'process', property: 'stdout', message: 'Never write to stdout in an MCP server.' },
      ],
      '@typescript-eslint/no-explicit-any': 'off',
    },
  },
  {
    files: ['servers/**/test/**/*.ts'],
    rules: { 'no-console': 'off', 'no-restricted-properties': 'off' },
  },
  {
    // The guard itself rebinds console methods.
    files: ['servers/shared-ts/src/stdio-guard.ts'],
    rules: { 'no-console': 'off' },
  },
);
