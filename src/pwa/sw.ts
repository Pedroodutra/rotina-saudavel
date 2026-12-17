/// <reference lib="webworker" />
import { cleanupOutdatedCaches, createHandlerBoundToURL, precacheAndRoute, type PrecacheEntry } from 'workbox-precaching';
import { NavigationRoute, registerRoute } from 'workbox-routing';
import { handleNotificationClick } from './sw-handlers';

/**
 * Service worker do app (D3-11, modo `injectManifest`). Repete o que o
 * `generateSW` fazia e trata o toque na notificação do dia (T-324, `sw-handlers.ts`):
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

// Notificação do dia (T-324): botões gravam na fila de eventos (nunca no banco principal).
self.addEventListener('notificationclick', (event: NotificationEvent) => {
  handleNotificationClick(self, event);
});
