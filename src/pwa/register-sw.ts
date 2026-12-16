import { registerSW } from 'virtual:pwa-register';

/**
 * Registro do service worker com atualização sob demanda (H1):
 * usa `registerSW` de 'virtual:pwa-register' (registerType 'prompt'). Quando o
 * Workbox encontra uma versão nova já baixada (`onNeedRefresh`), chama
 * `onUpdateAvailable(apply)`; a UI mostra "Nova versão disponível" e só chama
 * `apply()` quando a pessoa tocar — `apply` ativa o SW novo e recarrega a página.
 */
export function registerServiceWorker(onUpdateAvailable: (apply: () => Promise<void>) => void): void {
  if (typeof navigator === 'undefined' || !('serviceWorker' in navigator)) return;
  const updateSW = registerSW({
    immediate: true,
    onNeedRefresh() {
      onUpdateAvailable(() => updateSW(true));
    },
  });
}
