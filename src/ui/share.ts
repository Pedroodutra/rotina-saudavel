/** Como o arquivo chegou à pessoa; `canceled` = ela fechou o Compartilhar. */
/**
 * `needs_gesture` = o sistema recusou o Compartilhar porque o toque "expirou"
 * (o iPhone exige um toque recente; derivar a senha do backup demora). A tela
 * deve mostrar um botão para a pessoa tocar de novo.
 */
export type DeliveryResult = 'shared' | 'downloaded' | 'canceled' | 'needs_gesture';

/**
 * Entrega um arquivo gerado no aparelho: abre o Compartilhar do sistema quando
 * ele aceita arquivos (Salvar no Drive, Arquivos, Calendário…); senão baixa.
 */
export async function deliverFile(file: File, options: { retryOnGesture?: boolean } = {}): Promise<DeliveryResult> {
  const nav = navigator as Navigator & Partial<Pick<Navigator, 'canShare' | 'share'>>;
  if (typeof nav.canShare === 'function' && typeof nav.share === 'function' && nav.canShare({ files: [file] })) {
    try {
      await nav.share({ files: [file] });
      return 'shared';
    } catch (error) {
      if (error instanceof DOMException && error.name === 'AbortError') return 'canceled';
      if (options.retryOnGesture && error instanceof DOMException && error.name === 'NotAllowedError') {
        return 'needs_gesture';
      }
      // Compartilhar falhou por outro motivo: cai para o download.
    }
  }
  downloadFile(file);
  return 'downloaded';
}

function downloadFile(file: File): void {
  const url = URL.createObjectURL(file);
  const link = document.createElement('a');
  link.href = url;
  link.download = file.name;
  link.hidden = true;
  document.body.appendChild(link);
  link.click();
  link.remove();
  // Dá tempo ao navegador de iniciar o download antes de liberar o blob.
  setTimeout(() => URL.revokeObjectURL(url), 60_000);
}
