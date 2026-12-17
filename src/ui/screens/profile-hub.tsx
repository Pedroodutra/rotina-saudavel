import { useCallback, useEffect, useRef, useState } from 'preact/hooks';
import { Segmented, type Segment } from '../components/segmented';
import type { ScreenProps } from '../tabs';
import { CycleScreen } from './cycle';
import { EnergyScreen } from './energy';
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
 */
export function ProfileHub({ data, value, onChange }: ProfileHubProps) {
  const [modules, setModules] = useState<Modules | null>(null);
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

  return (
    <div class="hub">
      <Segmented label="Perfil" segments={segments} value={current} onChange={onChange} />
      {current === 'level' && <LevelScreen data={data} />}
      {current === 'cycle' && <CycleScreen data={data} />}
      {current === 'energy' && <EnergyScreen data={data} />}
      {current === 'settings' && <SettingsScreen data={data} onModulesChanged={onModulesChanged} />}
    </div>
  );
}
