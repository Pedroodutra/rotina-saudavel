import { useState } from 'preact/hooks';

interface OnboardingProps {
  /** Chamado só quando a pessoa confirma ter 18 anos ou mais. */
  onConfirmAdult: () => void;
  /** Desabilita os botões enquanto a confirmação é gravada. */
  busy?: boolean;
}

/**
 * Primeira abertura (H2). Não pede data de nascimento: só a confirmação.
 * Recusar não grava nada e mostra o bloqueio (dá para voltar se foi engano).
 */
export function OnboardingScreen({ onConfirmAdult, busy = false }: OnboardingProps) {
  const [declined, setDeclined] = useState(false);

  if (declined) {
    return (
      <section class="onboarding" aria-labelledby="onboarding-titulo">
        <h1 id="onboarding-titulo">Rotina Saudável</h1>
        <p class="onboarding__lead">Este app é somente para maiores de 18 anos.</p>
        <p class="muted">Nenhum dado foi gravado neste aparelho.</p>
        <div class="stack">
          <button type="button" class="btn" onClick={() => setDeclined(false)}>
            Voltar
          </button>
        </div>
      </section>
    );
  }

  return (
    <section class="onboarding" aria-labelledby="onboarding-titulo">
      <h1 id="onboarding-titulo">Rotina Saudável</h1>
      <p class="onboarding__lead">Água, remédios e treino num só lugar, no seu ritmo.</p>
      <ul class="onboarding__points">
        <li>Funciona sem internet. Seus dados ficam só neste aparelho.</li>
        <li>O app organiza lembretes e guarda o que você registrar. Ele não dá orientação médica.</li>
        <li>É destinado a pessoas com 18 anos ou mais.</li>
      </ul>
      <div class="stack">
        <button type="button" class="btn btn--primary" disabled={busy} onClick={() => onConfirmAdult()}>
          Tenho 18 anos ou mais
        </button>
        <button type="button" class="btn" disabled={busy} onClick={() => setDeclined(true)}>
          Tenho menos de 18 anos
        </button>
      </div>
    </section>
  );
}
