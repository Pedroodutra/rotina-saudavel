/// <reference lib="webworker" />
import { cleanupOutdatedCaches, createHandlerBoundToURL, precacheAndRoute, type PrecacheEntry } from 'workbox-precaching';
import { NavigationRoute, registerRoute } from 'workbox-routing';

/**
 * Service worker do app (D3-11, modo `injectManifest`). Repete o que o
 * `generateSW` fazia e abre espaço para a notificação do dia (T-324):
 * - precache de todo o build (`self.__WB_MANIFEST`, injetado pelo vite-plugin-pwa)
 *   e limpeza dos caches de versões antigas;
 * - navegações respondidas com o `index.html` precacheado (funciona offline, inclusive
 *   publicado num subcaminho via BASE_PATH);
 * - registerType 'prompt': a versão nova só é ativada quando a página manda
 *   `{ type: 'SKIP_WAITING' }` (o "Atualizar" do H1, via `updateSW(true)`).
 * Sem runtime caching e sem `fetch` próprio: o app não faz requisições para fora.
 */

declare let self: ServiceWorkerGlobalScope & { __WB_MANIFEST: Array<PrecacheEntry | string> };

precacheAndRoute(self.__WB_MANIFEST);
cleanupOutdatedCaches();

registerRoute(new NavigationRoute(createHandlerBoundToURL(`${import.meta.env.BASE_URL}index.html`)));

self.addEventListener('message', (event: ExtendableMessageEvent) => {
  const message: unknown = event.data;
  if (typeof message === 'object' && message !== null && (message as { type?: unknown }).type === 'SKIP_WAITING') {
    void self.skipWaiting();
  }
});

self.addEventListener('notificationclick', (_event: NotificationEvent) => {
  // Os botões da notificação do dia chegam no T-324 (sw-handlers.ts).
});
