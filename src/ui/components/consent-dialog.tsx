import type { ComponentChildren } from 'preact';
import { useEffect, useRef } from 'preact/hooks';

interface ConsentDialogProps {
  /** id único na tela, usado para ligar título e texto ao diálogo. */
  id: string;
  title: string;
  /** Explicação curta do módulo e do que será gravado. */
  children: ComponentChildren;
  /** Versão do texto de consentimento (gravada junto com a data ao aceitar). */
  policyVersion: string;
  onAccept: () => void;
  onCancel: () => void;
  busy?: boolean;
  /**
   * Ao fechar, devolve o foco a quem abriu o diálogo? Padrão: sim (cancelar, Esc).
   * Passe `false` quando a tela vai levar o foco a outro lugar (por exemplo, depois de
   * aceitar, o botão "Ligar X" vira "Desligar X" e a tela foca o novo botão).
   * Lido no momento em que o diálogo fecha.
   */
  returnFocus?: boolean;
  /** Chamado depois que o diálogo fecha (já desmontado), com `true` se o foco voltou para quem abriu. */
  onClosed?: (focusReturned: boolean) => void;
}

const FOCUSABLE = 'button:not([disabled]), [href], input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])';

/**
 * Consentimento separado para ligar um módulo opcional (H12, H15).
 * Modal: o foco vai para "Cancelar" (a opção que não muda nada), Tab fica preso no
 * diálogo, Esc cancela e, ao fechar, o foco volta para quem abriu.
 */
export function ConsentDialog({
  id,
  title,
  children,
  policyVersion,
  onAccept,
  onCancel,
  busy = false,
  returnFocus = true,
  onClosed,
}: ConsentDialogProps) {
  const dialogRef = useRef<HTMLDivElement>(null);
  const cancelRef = useRef<HTMLButtonElement>(null);
  // O fechamento lê a última versão destas props (o efeito abaixo roda uma vez só).
  const closeRef = useRef({ returnFocus, onClosed });
  closeRef.current = { returnFocus, onClosed };

  useEffect(() => {
    const opener = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    cancelRef.current?.focus();
    return () => {
      const { returnFocus: restore, onClosed: closed } = closeRef.current;
      let returned = false;
      if (restore && opener && opener.isConnected) {
        opener.focus();
        returned = document.activeElement === opener;
      }
      closed?.(returned);
    };
  }, []);

  function onKeyDown(event: KeyboardEvent): void {
    if (event.key === 'Escape') {
      event.preventDefault();
      if (!busy) onCancel();
      return;
    }
    if (event.key !== 'Tab' || !dialogRef.current) return;
    const items = Array.from(dialogRef.current.querySelectorAll<HTMLElement>(FOCUSABLE));
    const first = items[0];
    const last = items[items.length - 1];
    if (!first || !last) {
      event.preventDefault();
      return;
    }
    const active = document.activeElement;
    if (event.shiftKey && (active === first || !dialogRef.current.contains(active))) {
      event.preventDefault();
      last.focus();
    } else if (!event.shiftKey && (active === last || !dialogRef.current.contains(active))) {
      event.preventDefault();
      first.focus();
    }
  }

  return (
    <div class="consent-dialog__backdrop">
      <div
        ref={dialogRef}
        class="consent-dialog"
        role="dialog"
        aria-modal="true"
        aria-labelledby={`${id}-titulo`}
        aria-describedby={`${id}-texto`}
        onKeyDown={onKeyDown}
      >
        <h2 id={`${id}-titulo`} class="consent-dialog__title">
          {title}
        </h2>
        <div id={`${id}-texto`} class="consent-dialog__body">
          {children}
        </div>
        <p class="muted consent-dialog__version">
          Ao aceitar, o app grava a data e a versão deste texto ({policyVersion}).
        </p>
        <div class="card__actions">
          <button type="button" class="btn btn--primary" disabled={busy} onClick={onAccept}>
            Aceitar e ligar
          </button>
          <button type="button" class="btn" ref={cancelRef} disabled={busy} onClick={onCancel}>
            Cancelar
          </button>
        </div>
      </div>
    </div>
  );
}
