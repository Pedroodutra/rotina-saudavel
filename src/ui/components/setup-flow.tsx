import type { ScreenProps } from '../tabs';

interface SetupFlowProps extends ScreenProps {
  /** Concluído (Balanço ligado) ou pulado: a casca volta para Hoje. */
  onDone: (result: 'enabled' | 'skipped') => void;
}

/**
 * Cadastro inicial (H17): altura, ano de nascimento, peso, sexo da fórmula e
 * nível de atividade, uma tela por vez com "Pular"; depois a explicação do
 * Balanço e o consentimento com "Ligar o Balanço" em destaque.
 */
export function SetupFlow(_props: SetupFlowProps) {
  // SCAFFOLD: substituir em T-308
  return <p class="muted">Em construção.</p>;
}
