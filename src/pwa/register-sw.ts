/**
 * Registro do service worker com atualização sob demanda (H1):
 * usa `registerSW` de 'virtual:pwa-register' com `onNeedRefresh` ⇒ chama
 * `onUpdateAvailable(apply)`; a UI mostra "Nova versão disponível" e só chama
 * `apply()` quando a pessoa tocar.
 */
export function registerServiceWorker(_onUpdateAvailable: (apply: () => Promise<void>) => void): void {
  // SCAFFOLD: substituir em T-014
  throw new Error('não implementado');
}
