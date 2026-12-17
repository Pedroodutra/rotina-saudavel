import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it, vi } from 'vitest';

/**
 * T-322 (D3-11): configuração do PWA com `injectManifest`.
 * - `strategies: 'injectManifest'`, `srcDir: 'src/pwa'`, `filename: 'sw.ts'`
 *   (a saída continua `/sw.js`, que o e2e procura);
 * - `registerType: 'prompt'` e `injectRegister: false` (o `register-sw.ts` não muda);
 * - o precache continua cobrindo js/css/html/svg/png/ico (o chunk da TACO entra);
 * - o manifesto do app não muda;
 * - workbox-precaching/routing/core declarados em devDependencies na 7.4.1 (a
 *   versão que já está em node_modules, sem rede).
 * O `VitePWA` é simulado para capturar as opções que o `vite.config.ts` passa.
 */

const capturado = vi.hoisted(() => ({ opcoes: undefined as Record<string, unknown> | undefined }));

vi.mock('vite-plugin-pwa', () => ({
  VitePWA: (opcoes: Record<string, unknown>) => {
    capturado.opcoes = opcoes;
    return [];
  },
}));

const RAIZ = resolve(dirname(fileURLToPath(import.meta.url)), '../..');

async function opcoesPwa(): Promise<Record<string, unknown>> {
  await import('../../vite.config');
  if (!capturado.opcoes) throw new Error('vite.config.ts não chamou VitePWA');
  return capturado.opcoes;
}

function objeto(valor: unknown, nome: string): Record<string, unknown> {
  if (typeof valor !== 'object' || valor === null) throw new Error(`${nome} ausente`);
  return valor as Record<string, unknown>;
}

describe('vite.config.ts: service worker próprio (injectManifest)', () => {
  it('usa a estratégia injectManifest', async () => {
    expect((await opcoesPwa()).strategies).toBe('injectManifest');
  });

  it('o código do SW fica em src/pwa/sw.ts', async () => {
    const o = await opcoesPwa();
    expect(o.srcDir).toBe('src/pwa');
    expect(o.filename).toBe('sw.ts');
  });

  it('continua com registerType "prompt" e sem registro injetado', async () => {
    const o = await opcoesPwa();
    expect(o.registerType).toBe('prompt');
    expect(o.injectRegister).toBe(false);
  });

  it('o precache continua cobrindo js, css, html, svg, png e ico', async () => {
    const im = objeto((await opcoesPwa()).injectManifest, 'injectManifest');
    expect(im.globPatterns).toEqual(['**/*.{js,css,html,svg,png,ico}']);
  });

  it('o manifesto do app continua o mesmo (nome, abreviação, exibição e ícones)', async () => {
    const m = objeto((await opcoesPwa()).manifest, 'manifest');
    expect(m).toMatchObject({ name: 'Rotina Saudável', short_name: 'Rotina', lang: 'pt-BR', display: 'standalone' });
    expect(Array.isArray(m.icons) ? m.icons : []).toHaveLength(3);
  });
});

describe('package.json: Workbox declarado sem rede', () => {
  const pkg = JSON.parse(readFileSync(resolve(RAIZ, 'package.json'), 'utf8')) as {
    devDependencies?: Record<string, string>;
  };

  it.each(['workbox-precaching', 'workbox-routing', 'workbox-core'])('%s em devDependencies na 7.4.1', (nome) => {
    expect(pkg.devDependencies?.[nome]).toMatch(/^[\^~]?7\.4\.1$/);
  });
});
