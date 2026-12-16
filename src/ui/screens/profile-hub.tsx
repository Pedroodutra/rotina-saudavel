import type { ScreenProps } from '../tabs';

/**
 * Aba Perfil: segmentos Nível · Ciclo (só se ligado) · Balanço · Ajustes.
 * Só a casca: cada segmento renderiza a tela já existente, sem mudá-la.
 */
export function ProfileHub({ data: _data }: ScreenProps) {
  // SCAFFOLD: substituir em T-115
  return (
    <section aria-labelledby="perfil-titulo">
      <h1 id="perfil-titulo">Perfil</h1>
      <p class="muted">Em construção.</p>
    </section>
  );
}
