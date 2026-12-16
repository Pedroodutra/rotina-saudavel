interface UpdateBannerProps {
  /** Aplica a nova versão (recarrega). Só é chamado no toque. */
  onApply: () => void;
}

/** Aviso discreto de nova versão (H1): nunca atualiza sozinho. */
export function UpdateBanner({ onApply }: UpdateBannerProps) {
  return (
    <div class="update-banner">
      <p role="status" class="update-banner__text">
        Nova versão disponível.
      </p>
      <button type="button" class="btn btn--primary" onClick={() => onApply()}>
        Atualizar
      </button>
    </div>
  );
}
