import { useState } from 'preact/hooks';
import type { DataLayer } from '../data';
import { TABS, type TabId } from './tabs';

interface AppProps {
  data: DataLayer;
}

/**
 * Casca do app: barra de abas inferior e troca de tela por estado local
 * (sem biblioteca de rotas — são só 5 telas).
 */
// SCAFFOLD: substituir em T-010 (portão de onboarding 18+, aviso de nova versão, acessibilidade da barra)
export function App({ data }: AppProps) {
  const [tab, setTab] = useState<TabId>('today');
  const current = TABS.find((t) => t.id === tab) ?? TABS[0];
  if (!current) return null;
  const { Screen } = current;
  return (
    <div class="app">
      <main class="screen">
        <Screen data={data} />
      </main>
      <nav class="tabbar" aria-label="Seções">
        {TABS.map((t) => (
          <button
            key={t.id}
            type="button"
            aria-current={t.id === tab ? 'page' : undefined}
            onClick={() => setTab(t.id)}
          >
            {t.label}
          </button>
        ))}
      </nav>
    </div>
  );
}
