import { useEffect, useRef } from 'preact/hooks';

interface TrainingConfirmProps {
  title: string;
  message: string;
  confirmLabel: string;
  busy?: boolean;
  onConfirm: () => void;
  onCancel: () => void;
}

/** Confirmação explícita (concluir, pular, descartar). Esc ou "Cancelar" fecham sem fazer nada. */
export function TrainingConfirm({ title, message, confirmLabel, busy = false, onConfirm, onCancel }: TrainingConfirmProps) {
  const cancelRef = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    cancelRef.current?.focus();
  }, []);

  function onKeyDown(event: KeyboardEvent): void {
    if (event.key === 'Escape') onCancel();
  }

  return (
    <div class="training-confirm__backdrop">
      <div
        class="training-confirm"
        role="dialog"
        aria-modal="true"
        aria-labelledby="training-confirm-titulo"
        aria-describedby="training-confirm-texto"
        onKeyDown={onKeyDown}
      >
        <h2 id="training-confirm-titulo">{title}</h2>
        <p id="training-confirm-texto">{message}</p>
        <div class="card__actions">
          <button ref={cancelRef} type="button" class="btn" onClick={() => onCancel()}>
            Cancelar
          </button>
          <button type="button" class="btn btn--primary" disabled={busy} onClick={() => onConfirm()}>
            {confirmLabel}
          </button>
        </div>
      </div>
    </div>
  );
}
