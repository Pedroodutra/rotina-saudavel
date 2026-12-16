interface OnboardingProps {
  /** Chamado só quando a pessoa confirma ter 18 anos ou mais. */
  onConfirmAdult: () => void;
}

// SCAFFOLD: substituir em T-010
export function OnboardingScreen(_props: OnboardingProps) {
  return (
    <section>
      <h1>Rotina Saudável</h1>
      <p>Em construção.</p>
    </section>
  );
}
