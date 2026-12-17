import { defineConfig } from 'vite';
import preact from '@preact/preset-vite';
import { VitePWA } from 'vite-plugin-pwa';

// O service worker é nosso (D3-11, modo injectManifest): src/pwa/sw.ts, servido em
// /sw.js, com precache de todo o build e fallback de navegação para o index.html.
// registerType 'prompt' = a nova versão só é ativada quando a pessoa tocar em
// "Atualizar" (H1, mensagem SKIP_WAITING); o registro fica em src/pwa/register-sw.ts.
// Sem runtime caching: o app não faz requisições para fora da própria origem.
// BASE_PATH permite publicar num subcaminho (ex.: GitHub Pages em /rotina-saudavel/).
// Sem a variável, o app fica na raiz (Cloudflare Pages, Netlify, testes e e2e).
const base = process.env.BASE_PATH ?? '/';

export default defineConfig({
  base,
  // manifest.json em dist/.vite/ é lido por scripts/check-bundle.mjs.
  build: { manifest: true },
  plugins: [
    preact(),
    VitePWA({
      strategies: 'injectManifest',
      srcDir: 'src/pwa',
      filename: 'sw.ts',
      registerType: 'prompt',
      injectRegister: false,
      // Os ícones já entram pelo globPatterns; não duplicar com includeAssets.
      includeManifestIcons: false,
      manifest: {
        name: 'Rotina Saudável',
        short_name: 'Rotina',
        description:
          'Água, remédios, treino, alimentação, foco, ciclo (opcional), XP/nível e balanço energético estimado (opcional) — 100% offline, dados só no aparelho.',
        lang: 'pt-BR',
        start_url: base,
        scope: base,
        display: 'standalone',
        background_color: '#ffffff',
        theme_color: '#2f7d5b',
        // Gerados por scripts/generate-icons.mjs.
        icons: [
          { src: 'icons/icon-192.png', sizes: '192x192', type: 'image/png', purpose: 'any' },
          { src: 'icons/icon-512.png', sizes: '512x512', type: 'image/png', purpose: 'any' },
          { src: 'icons/icon-512-maskable.png', sizes: '512x512', type: 'image/png', purpose: 'maskable' },
        ],
      },
      injectManifest: {
        // manifest.webmanifest entra automaticamente pelo plugin. O fallback de
        // navegação e a limpeza de caches antigos ficam no próprio sw.ts.
        globPatterns: ['**/*.{js,css,html,svg,png,ico}'],
      },
    }),
  ],
});
