import { useEffect, useState } from 'preact/hooks';
import type { DataLayer } from '../data';
import { ADULT_NOTICE_VERSION } from '../data/repositories/profile-repo';
import { UpdateBanner } from './components/update-banner';
import { OnboardingScreen } from './screens/onboarding';
import { FocusScreen } from './screens/focus';
import { HealthHub, type HealthSegment } from './screens/health-hub';
import { ProfileHub, type ProfileSegment } from './screens/profile-hub';
import { TodayScreen } from './screens/today';
import { TrainingScreen } from './screens/training';
import { TABS, type TabId } from './tabs';

interface AppProps {
  data: DataLayer;
  /** Há nova versão esperando (o T-014 liga isto ao service worker). */
  updateAvailable?: boolean;
  /** Aplica a nova versão; só é chamado quando a pessoa toca em "Atualizar". */
  onApplyUpdate?: () => void;
}

type Phase = 'loading' | 'onboarding' | 'ready' | 'error';

/**
 * Casca do app: inicializa a cifra, aplica o portão 18+ (H2) e mostra a barra
 * de abas inferior com troca de tela por estado local (sem roteador — D8).
 */
export function App({ data, updateAvailable = false, onApplyUpdate }: AppProps) {
  const [phase, setPhase] = useState<Phase>('loading');
  const [saving, setSaving] = useState(false);
  const [tab, setTab] = useState<TabId>('today');
  // Segmento de cada hub, lembrado em memória enquanto o app está aberto (não é gravado).
  const [healthSegment, setHealthSegment] = useState<HealthSegment>('water');
  const [profileSegment, setProfileSegment] = useState<ProfileSegment>('level');

  useEffect(() => {
    let active = true;
    (async () => {
      await data.cipher.init();
      const profile = await data.profile.get();
      // Texto 18+ atualizado pede nova confirmação.
      const confirmed = profile?.adultConfirmedAt !== undefined && profile.adultNoticeVersion === ADULT_NOTICE_VERSION;
      if (active) setPhase(confirmed ? 'ready' : 'onboarding');
    })().catch(() => {
      if (active) setPhase('error');
    });
    return () => {
      active = false;
    };
  }, [data]);

  async function confirmAdult(): Promise<void> {
    setSaving(true);
    try {
      await data.profile.confirmAdult(new Date().toISOString());
      setTab('today');
      setPhase('ready');
    } catch {
      setPhase('error');
    } finally {
      setSaving(false);
    }
  }

  const banner = updateAvailable && onApplyUpdate ? <UpdateBanner onApply={onApplyUpdate} /> : null;

  if (phase !== 'ready') {
    return (
      <div class="app">
        {banner}
        <main class="screen screen--solo">
          {phase === 'loading' && <p class="muted">Carregando…</p>}
          {phase === 'error' && (
            <p role="alert">Não foi possível abrir os dados deste aparelho. Feche e abra o app de novo.</p>
          )}
          {phase === 'onboarding' && <OnboardingScreen onConfirmAdult={confirmAdult} busy={saving} />}
        </main>
      </div>
    );
  }

  return (
    <div class="app">
      {banner}
      <main class="screen">
        {tab === 'today' && (
          <TodayScreen data={data} onOpenTraining={() => setTab('training')} onOpenFocus={() => setTab('focus')} />
        )}
        {tab === 'training' && <TrainingScreen data={data} />}
        {tab === 'health' && <HealthHub data={data} value={healthSegment} onChange={setHealthSegment} />}
        {tab === 'focus' && <FocusScreen data={data} />}
        {tab === 'profile' && <ProfileHub data={data} value={profileSegment} onChange={setProfileSegment} />}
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
