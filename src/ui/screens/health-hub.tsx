import type { ScreenProps } from '../tabs';

/**
 * Aba Saúde: segmentos Água · Alimentação · Remédios (seção 6.3 do plano).
 * Só a casca: cada segmento renderiza a tela já existente, sem mudá-la.
 */
export function HealthHub({ data: _data }: ScreenProps) {
  // SCAFFOLD: substituir em T-115
  return (
    <section aria-labelledby="saude-titulo">
      <h1 id="saude-titulo">Saúde</h1>
      <p class="muted">Em construção.</p>
    </section>
  );
}
