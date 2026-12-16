# Contexto do repositório
Atualizado: 2026-12-16 (início do corte 2)

## Estado
- **Corte 1 completo e na `main`** (PR #1): PWA offline com Hoje, Água, Remédios, Treino e Ajustes
  (`.ics`, link de alarme, backup cifrado, exclusão por módulo), portão 18+ e aviso de nova versão.
- **Corte 2 em andamento** na branch `forja/corte-2`: Alimentação, Foco, Ciclo, XP/níveis e
  balanço energético estimado. Spec: `docs/forja/corte-2/especificacao.md`; plano: `docs/forja/corte-2/plano.md`.
- Spec de referência original: `docs/Plano_Rotina_Saudavel_v2_3.md` (RN/Expo). O repo implementa a
  variante PWA. Plano do corte 1, com as decisões que continuam valendo: `docs/forja/rotina-pwa/plano.md`.

## Stack
- Node 22.23, npm 10.9. TypeScript ~6.0 (strict, `noUncheckedIndexedAccess`, `exactOptionalPropertyTypes`).
- Vite 8 + `@preact/preset-vite`, Preact 11 (hooks, sem roteador nem store global).
- Dexie 4 (IndexedDB). date-fns 4 + date-fns-tz 3. WebCrypto (AES-256-GCM, PBKDF2).
- `vite-plugin-pwa` 2 (Workbox `generateSW`, `registerType: 'prompt'`).

## Estrutura
- `src/domain/`: TypeScript puro (regras, validações, cálculos). O ESLint proíbe importar Dexie, Preact, `data/` e `ui/`.
- `src/data/`: `db.ts` (schema Dexie versionado, é o contrato), `field-cipher.ts` (chave AES-GCM não exportável),
  `repositories/*`, `backup-service.ts`, `delete-service.ts` e `index.ts` (`createDataLayer`, a raiz de composição).
  Não pode importar a UI.
- `src/ui/`: `app.tsx` (casca, portão 18+, barra de abas), `tabs.ts` (registro de abas), `screens/*`, `components/*`, CSS por tela.
- `src/pwa/register-sw.ts`: registro do service worker e o "Atualizar".

## Testes e CI
- Vitest 5. Domínio em ambiente `node`. Dados com `fake-indexeddb/auto` e um `new RotinaDB('nome-único')` por teste.
  Telas com `// @vitest-environment happy-dom` + `@testing-library/preact`. Os testes ficam ao lado do arquivo (`x.ts` → `x.test.ts`).
  Os testes de revisão usam o sufixo `*.review.test.ts(x)`.
- e2e: Playwright (`e2e/offline.spec.ts`): build + `vite preview`, instala o SW, fica offline, percorre as abas e registra água.
  Neste container o Chromium baixado pelo Playwright não existe. Use
  `PLAYWRIGHT_CHROMIUM_PATH=/opt/pw-browsers/chromium-1243/chrome-linux64/chrome`.
- CI local de custo zero: `npm run ci` (lint → typecheck → test → build → orçamento de bundle → e2e).
  `npm run ci -- --fast` (sem build nem e2e) roda no hook `pre-push` (`.githooks/`). O GitHub Actions só roda sob demanda.
- Orçamento: JS inicial ≤ 300 KB gzip (`npm run check:bundle`). Era 70,5 KB no início do corte 2.

## Ambiente
- Container Linux sem celular. A validação em aparelho real (`.ics`, alarme, Compartilhar, instalação) fica com o usuário (Pedro).
- Commits: `git -c user.name="Claude" -c user.email="noreply@anthropic.com" commit`, com as linhas de atribuição no fim.
  Não fazer push sem pedido.
