import { defineConfig } from 'vitest/config';
import preact from '@preact/preset-vite';

// Padrão 'node' (sem DOM): se um teste de domínio precisar de DOM, a regra
// vazou para a UI. Testes de tela (*.test.tsx) declaram no topo:
//   // @vitest-environment happy-dom
// Testes de repositório importam 'fake-indexeddb/auto' no próprio arquivo.
export default defineConfig({
  plugins: [preact()],
  test: {
    environment: 'node',
    include: ['src/**/*.test.ts', 'src/**/*.test.tsx'],
    // e2e/ é do Playwright (npm run e2e), não do vitest.
    exclude: ['e2e/**', 'node_modules/**', 'dist/**'],
  },
});
