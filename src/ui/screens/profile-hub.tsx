import { useCallback, useEffect, useRef, useState } from 'preact/hooks';
import { Segmented, type Segment } from '../components/segmented';
import type { ScreenProps } from '../tabs';
import { CycleScreen } from './cycle';
import { EnergyScreen } from './energy';
import { EvolutionScreen } from './evolution';
import { LevelScreen } from './level';
import { SettingsScreen } from './settings';

export type ProfileSegment = 'level' | 'cycle' | 'energy' | 'settings';

interface Modules {
  cycle: boolean;
  energy: boolean;
}

interface ProfileHubProps extends ScreenProps {
  /** Segmento escolhido (a casca guarda para lembrar ao voltar à aba). */
  value: ProfileSegment;
  onChange: (segment: ProfileSegment) => void;
}

function segmentsFor(modules: Modules): Segment<ProfileSegment>[] {
  const list: Segment<ProfileSegment>[] = [{ id: 'level', label: 'Nível' }];
  if (modules.cycle) list.push({ id: 'cycle', label: 'Ciclo' });
  if (modules.energy) list.push({ id: 'energy', label: 'Balanço' });
  list.push({ id: 'settings', label: 'Ajustes' });
  return list;
}

/**
 * Aba Perfil: segmentos Nível · Ciclo (só se ligado) · Balanço (só se ligado) · Ajustes (D12).
 * Relê os módulos ao abrir a aba (montagem) e quando Ajustes avisa (`onModulesChanged`).
 * Cada segmento renderiza a tela já existente, com o próprio `<h1>`.
 * Evolução (H25) é um botão logo abaixo do grupo, fora dele (D3-14: os segmentos são
 * fixos até o corte 4); aberta, ocupa o lugar do segmento e nenhum segmento fica
 * pressionado. Tocar um segmento volta a ele; tocar "Evolução" de novo volta ao anterior.
 */
export function ProfileHub({ data, value, onChange }: ProfileHubProps) {
  const [modules, setModules] = useState<Modules | null>(null);
  const [evolution, setEvolution] = useState(false);
  const request = useRef(0);

  const refresh = useCallback(async () => {
    const id = ++request.current;
    try {
      const [cycle, energy] = await Promise.all([data.cycle.isEnabled(), data.energy.isEnabled()]);
      if (id === request.current) setModules({ cycle, energy });
    } catch {
      // Sem conseguir ler, mostra só o que sempre existe.
      if (id === request.current) setModules({ cycle: false, energy: false });
    }
  }, [data]);

  useEffect(() => {
    void refresh();
    return () => {
      request.current++;
    };
  }, [refresh]);

  const segments = modules ? segmentsFor(modules) : null;
  const available = segments?.some((s) => s.id === value) ?? false;

  // O segmento escolhido sumiu (módulo desligado): volta para Nível.
  useEffect(() => {
    if (modules && !available) onChange('level');
  }, [modules, available, onChange]);

  const onModulesChanged = useCallback(() => {
    void refresh();
  }, [refresh]);

  if (!segments) return <p class="muted">Carregando…</p>;
  const current: ProfileSegment = available ? value : 'level';

  function chooseSegment(segment: ProfileSegment): void {
    setEvolution(false);
    onChange(segment);
  }

  return (
    <div class="hub">
      <Segmented label="Perfil" segments={segments} value={evolution ? null : current} onChange={chooseSegment} />
      <button
        type="button"
        class="btn hub__extra"
        aria-pressed={evolution ? 'true' : 'false'}
        onClick={() => setEvolution((open) => !open)}
      >
        Evolução
      </button>
      {evolution ? (
        <EvolutionScreen data={data} />
      ) : (
        <>
          {current === 'level' && <LevelScreen data={data} />}
          {current === 'cycle' && <CycleScreen data={data} />}
          {current === 'energy' && <EnergyScreen data={data} />}
          {current === 'settings' && <SettingsScreen data={data} onModulesChanged={onModulesChanged} />}
        </>
      )}
    </div>
  );
}
