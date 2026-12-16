import { useEffect, useRef } from 'preact/hooks';

interface SettingsConfirmProps {
  /** id único na tela, usado para ligar título e texto ao diálogo. */
  id: string;
  title: string;
  message: string;
  confirmLabel: string;
  onConfirm: () => void;
  onCancel: () => void;
  busy?: boolean;
}

/**
 * Confirmação em linha para ações que substituem ou apagam dados.
 * O foco vai para "Cancelar" (a opção que não muda nada); Esc também cancela.
 */
export function SettingsConfirm({ id, title, message, confirmLabel, onConfirm, onCancel, busy = false }: SettingsConfirmProps) {
  const cancelRef = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    cancelRef.current?.focus();
  }, []);

  function onKeyDown(event: KeyboardEvent): void {
    if (event.key === 'Escape' && !busy) onCancel();
  }

  return (
    <div
      class="settings-confirm"
      role="alertdialog"
      aria-labelledby={`${id}-titulo`}
      aria-describedby={`${id}-texto`}
      onKeyDown={onKeyDown}
    >
      <p id={`${id}-titulo`} class="settings-confirm__title">
        {title}
      </p>
      <p id={`${id}-texto`}>{message}</p>
      <div class="card__actions">
        <button type="button" class="btn btn--danger" disabled={busy} onClick={onConfirm}>
          {confirmLabel}
        </button>
        <button type="button" class="btn" ref={cancelRef} disabled={busy} onClick={onCancel}>
          Cancelar
        </button>
      </div>
    </div>
  );
}
