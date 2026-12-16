import js from '@eslint/js';
import tseslint from 'typescript-eslint';
import globals from 'globals';

export default tseslint.config(
  { ignores: ['dist/', 'dev-dist/', 'node_modules/', 'coverage/', 'playwright-report/', 'test-results/'] },
  js.configs.recommended,
  ...tseslint.configs.strict,
  {
    languageOptions: { globals: { ...globals.browser, ...globals.node } },
    rules: {
      '@typescript-eslint/no-unused-vars': ['error', { argsIgnorePattern: '^_', varsIgnorePattern: '^_' }],
    },
  },
  // Regra de arquitetura: o domínio é puro. Não pode importar UI, dados, Dexie nem Preact.
  {
    files: ['src/domain/**/*.ts'],
    rules: {
      'no-restricted-imports': [
        'error',
        {
          patterns: [
            { group: ['dexie', 'dexie/*', 'preact', 'preact/*'], message: 'Domínio é puro: sem Dexie/Preact.' },
            { group: ['**/data/**', '**/ui/**', '**/pwa/**'], message: 'Domínio não depende de dados/UI.' },
          ],
        },
      ],
    },
  },
  // A camada de dados não conhece a UI.
  {
    files: ['src/data/**/*.ts'],
    rules: {
      'no-restricted-imports': [
        'error',
        { patterns: [{ group: ['preact', 'preact/*', '**/ui/**'], message: 'Dados não dependem da UI.' }] },
      ],
    },
  },
);
