import { useEffect, useLayoutEffect, useRef, useState } from 'preact/hooks';
import type { DataLayer } from '../data';
import type { ProfileRecord } from '../data/db';
import { ADULT_NOTICE_VERSION } from '../data/repositories/profile-repo';
import type { DaySummaryTarget } from '../domain/day-summary';
import type { SetupStatus } from '../domain/setup';
import { startDayNotificationSync, syncDayNotification } from '../pwa/notification-sync';
import { listenToServiceWorker, OPEN_TARGET_PARAM, type OpenTarget } from '../pwa/notifications';
import { SetupFlow } from './components/setup-flow';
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

/** Lê e tira da URL o destino com que o SW abriu o app (`?abrir=agua`). */
function takeOpenTarget(): OpenTarget | undefined {
  if (typeof window === 'undefined') return undefined;
  const url = new URL(window.location.href);
  const value = url.searchParams.get(OPEN_TARGET_PARAM);
  if (value === null) return undefined;
  url.searchParams.delete(OPEN_TARGET_PARAM);
  window.history.replaceState(window.history.state, '', url.pathname + url.search + url.hash);
  return value === 'agua' ? 'agua' : undefined;
}

/**
 * O cadastro inicial continua pendente? "Pendente com o Balanço ligado" conta como
 * concluído: o consentimento já foi gravado e só a gravação do status falhou (não
 * pedir o consentimento de novo). Nesse caso tenta gravar 'done' de novo.
 */
async function setupPending(data: DataLayer, profile: ProfileRecord | undefined): Promise<boolean> {
  if (profile?.setupStatus !== 'pending') return false;
  if (!(await data.energy.isEnabled())) return true;
  await data.profile.update({ setupStatus: 'done' }).catch(() => undefined);
  return false;
}

const SUMMARY_SEGMENT: Record<Exclude<DaySummaryTarget, 'training'>, HealthSegment> = {
  water: 'water',
  nutrition: 'nutrition',
  medications: 'medications',
};

/**
 * Casca do app: inicializa a cifra, aplica o portão 18+ (H2) e mostra a barra
 * de abas inferior com troca de tela por estado local (sem roteador — D8).
 */
export function App({ data, updateAvailable = false, onApplyUpdate }: AppProps) {
  const [phase, setPhase] = useState<Phase>('loading');
  const [saving, setSaving] = useState(false);
  // `?abrir=agua` (toque na notificação do dia) abre Saúde → Água, sempre depois do portão 18+.
  const [openTarget] = useState(takeOpenTarget);
  const [tab, setTab] = useState<TabId>(openTarget === 'agua' ? 'health' : 'today');
  // Segmento de cada hub, lembrado em memória enquanto o app está aberto (não é gravado).
  const [healthSegment, setHealthSegment] = useState<HealthSegment>('water');
  const [profileSegment, setProfileSegment] = useState<ProfileSegment>('level');
  // Cadastro inicial (H17) no lugar de Hoje, com a barra de abas.
  const [setupOpen, setSetupOpen] = useState(false);
  // Sobe quando a fila do SW gravou algo no banco: as telas abertas leem de novo
  // (sem remontar, para não perder o que a pessoa estiver digitando).
  const [dataVersion, setDataVersion] = useState(0);
  // Ao sair do cadastro inicial, o foco vai para o h1 de Hoje.
  const [focusToday, setFocusToday] = useState(false);
  const mainRef = useRef<HTMLElement>(null);

  useEffect(() => {
    let active = true;
    (async () => {
      await data.cipher.init();
      const profile = await data.profile.get();
      // Texto 18+ atualizado pede nova confirmação.
      const confirmed = profile?.adultConfirmedAt !== undefined && profile.adultNoticeVersion === ADULT_NOTICE_VERSION;
      const pending = confirmed && (await setupPending(data, profile));
      if (!active) return;
      setSetupOpen(pending);
      setPhase(confirmed ? 'ready' : 'onboarding');
    })().catch(() => {
      if (active) setPhase('error');
    });
    return () => {
      active = false;
    };
  }, [data]);

  const ready = phase === 'ready';

  // Ao abrir: catálogo ampliado (H19), fila do SW e notificação do dia (H21), e o SW pedindo Água.
  // Efeito de layout: no Preact 11 a limpeza de `useEffect` ao desmontar fica para depois da
  // pintura; aqui os ouvintes do SW e da visibilidade saem na hora em que a casca sai.
  useLayoutEffect(() => {
    if (!ready) return undefined;
    void data.training.ensureFullCatalog().catch(() => undefined);
    let active = true;
    const refresh = (): void => {
      if (active) setDataVersion((v) => v + 1);
    };
    const stopSync = startDayNotificationSync(data, refresh);
    const stopOpen = listenToServiceWorker(
      () => undefined,
      (target) => {
        if (target !== 'agua') return;
        openHealth('water');
        // Água pode já estar aberta: consolida o que houver e lê de novo.
        void syncDayNotification(data, new Date().toISOString()).then(refresh);
      },
    );
    return () => {
      active = false;
      stopSync();
      stopOpen();
    };
  }, [ready, data]);

  function openHealth(segment: HealthSegment): void {
    setHealthSegment(segment);
    setTab('health');
  }

  function openSummary(target: DaySummaryTarget): void {
    if (target === 'training') setTab('training');
    else openHealth(SUMMARY_SEGMENT[target]);
  }

  useLayoutEffect(() => {
    if (!focusToday) return;
    if (tab === 'today' && !setupOpen) mainRef.current?.querySelector<HTMLElement>('h1')?.focus();
    setFocusToday(false);
  }, [focusToday, tab, setupOpen]);

  function finishSetup(result: 'enabled' | 'skipped'): void {
    setSetupOpen(false);
    setFocusToday(true);
    const status: SetupStatus = result === 'enabled' ? 'done' : 'skipped';
    // Com o Balanço ligado, uma falha aqui não traz o cadastro de volta (`setupPending`).
    void data.profile.update({ setupStatus: status }).catch(() => undefined);
  }

  async function confirmAdult(): Promise<void> {
    setSaving(true);
    try {
      const before = await data.profile.get();
      const profile = await data.profile.confirmAdult(new Date().toISOString());
      // Instalação nova = primeira passagem pelo portão. Nova confirmação (texto 18+
      // atualizado) mantém o status que já existe.
      if (before?.adultConfirmedAt === undefined) {
        await data.profile.update({ setupStatus: 'pending' });
        setSetupOpen(true);
      } else {
        setSetupOpen(await setupPending(data, profile));
      }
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
      <main class="screen" ref={mainRef}>
        {tab === 'today' && setupOpen && <SetupFlow data={data} onDone={finishSetup} />}
        {tab === 'today' && !setupOpen && (
          <TodayScreen
            data={data}
            onOpenTraining={() => setTab('training')}
            onOpenFocus={() => setTab('focus')}
            onOpenSummary={openSummary}
            onOpenWizard={() => setTab('training')}
            onCompleteMeasures={() => setSetupOpen(true)}
            refreshKey={dataVersion}
          />
        )}
        {tab === 'training' && <TrainingScreen data={data} postWorkout />}
        {tab === 'health' && (
          <HealthHub data={data} value={healthSegment} onChange={setHealthSegment} refreshKey={dataVersion} />
        )}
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
