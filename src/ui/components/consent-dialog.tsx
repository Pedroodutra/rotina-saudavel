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
}

const FOCUSABLE = 'button:not([disabled]), [href], input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])';

/**
 * Consentimento separado para ligar um módulo opcional (H12, H15).
 * Modal: o foco vai para "Cancelar" (a opção que não muda nada), Tab fica preso no
 * diálogo, Esc cancela e, ao fechar, o foco volta para quem abriu.
 */
export function ConsentDialog({ id, title, children, policyVersion, onAccept, onCancel, busy = false }: ConsentDialogProps) {
  const dialogRef = useRef<HTMLDivElement>(null);
  const cancelRef = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    const opener = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    cancelRef.current?.focus();
    return () => {
      if (opener && opener.isConnected) opener.focus();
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
