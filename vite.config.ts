import { defineConfig } from 'vite';
import preact from '@preact/preset-vite';
import { VitePWA } from 'vite-plugin-pwa';

// O service worker é gerado pelo Workbox (modo generateSW) com precache de
// todo o build. registerType 'prompt' = a nova versão só é ativada quando a
// pessoa tocar em "Atualizar" (H1). Detalhes do fluxo de atualização: T-014.
export default defineConfig({
  plugins: [
    preact(),
    VitePWA({
      registerType: 'prompt',
      injectRegister: false,
      includeAssets: ['icons/*.svg'],
      manifest: {
        name: 'Rotina Saudável',
        short_name: 'Rotina',
        description: 'Água, medicamentos e treino — 100% offline.',
        lang: 'pt-BR',
        start_url: '/',
        scope: '/',
        display: 'standalone',
        background_color: '#ffffff',
        theme_color: '#2f7d5b',
        // SCAFFOLD: substituir em T-014 (ícones PNG 192/512 e maskable)
        icons: [{ src: 'icons/icon.svg', sizes: 'any', type: 'image/svg+xml', purpose: 'any' }],
      },
      workbox: {
        globPatterns: ['**/*.{js,css,html,svg,png,ico,webmanifest}'],
        navigateFallback: '/index.html',
        cleanupOutdatedCaches: true,
      },
    }),
  ],
});
