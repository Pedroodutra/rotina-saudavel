// @vitest-environment happy-dom
import 'fake-indexeddb/auto';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/preact';
import type { ComponentType } from 'preact';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createDataLayer, type DataLayer } from '../../data';
import { RotinaDB } from '../../data/db';
import { CYCLE_CONSENT_VERSION } from '../../domain/cycle';
import { ENERGY_CONSENT_VERSION } from '../../domain/energy';
import { deviceTimeZone, localToUtc } from '../../domain/time';
import type { DataModule } from '../../domain/types';
import type { ScreenProps } from '../tabs';
import { SettingsScreen } from './settings';

/**
 * Contrato de UI de Ajustes no corte 2 (T-114 / H12, H14, H15), fixado por estes testes:
 * - Prop opcional nova `onModulesChanged?: () => void`: chamada depois de ligar, desligar
 *   ou excluir os dados de Ciclo/Balanço (a casca relê o perfil).
 * - "Excluir dados": além de Água/Remédios/Treino, botões "Excluir dados de Alimentação",
 *   "Excluir dados de Foco", "Excluir dados de Ciclo" e "Excluir dados de Balanço". Cada um
 *   abre a mesma confirmação (role="alertdialog", "Excluir os dados de X?", "Sim, excluir",
 *   "Cancelar") e, ao confirmar, chama `data.deletion.deleteModule('nutrition' | 'focus' |
 *   'cycle' | 'energy')` e mostra "Dados de X excluídos.".
 * - Região (section com heading) "Módulos opcionais" com uma explicação curta de cada módulo:
 *   - Ciclo: texto que diz que ele "não prevê" (ovulação/fase); Balanço: texto com "estimativa".
 *   - Desligado: botão "Ligar Ciclo" / "Ligar Balanço". Clicar abre o diálogo de consentimento
 *     (`components/consent-dialog.tsx`, role="dialog", nome com "Ciclo"/"Balanço") com
 *     os botões "Aceitar e ligar" e "Cancelar".
 *     - "Aceitar e ligar" chama `data.cycle.enable` / `data.energy.enable` (grava o
 *       consentimento na versão vigente), fecha o diálogo e troca o botão por "Desligar X".
 *     - "Cancelar" fecha o diálogo e não liga nada nem grava consentimento.
 *   - Ligado: botão "Desligar Ciclo" / "Desligar Balanço", com texto dizendo que desligar
 *     "não apaga" os dados. Desligar é imediato (sem diálogo) e não apaga registros.
 */
type SettingsTestProps = ScreenProps & { onModulesChanged?: () => void; reload?: () => void };
const Tela = SettingsScreen as ComponentType<SettingsTestProps>;

const HOJE = '2026-12-16';
const FUSO = deviceTimeZone();
const AGORA = localToUtc(HOJE, '12:00', FUSO).utc;
const CONFIRMAR_EXCLUSAO = /sim, excluir/i;

let db: RotinaDB;
let data: DataLayer;

beforeEach(async () => {
  db = new RotinaDB(`teste-ajustes-c2-${crypto.randomUUID()}`);
  data = createDataLayer(db);
  await data.cipher.init();
  await data.profile.confirmAdult('2026-12-01T12:00:00.000Z');
});

afterEach(async () => {
  cleanup();
  vi.restoreAllMocks();
  await db.delete();
});

async function cadastrarAlimento(): Promise<void> {
  await data.nutrition.saveFood(
    {
      id: crypto.randomUUID(),
      name: 'Granola',
      baseQuantityMilli: 100_000,
      baseUnit: 'g',
      perBase: { energyMilliKcal: 250_000, proteinMg: 10_000, carbsMg: 40_000, fatMg: 5_000 },
    },
    AGORA,
  );
}

async function criarPlanoDeFoco(): Promise<void> {
  await data.focus.savePlan({ name: 'Leitura', targetDurationSeconds: 25 * 60, weekdays: [1, 3, 5] }, AGORA);
}

async function gravarCiclo(): Promise<void> {
  await data.cycle.enable(AGORA);
  await data.cycle.save({ entryType: 'daily_log', occurredOn: HOJE, symptoms: ['cramps'] }, AGORA);
}

async function gravarPeso(): Promise<void> {
  await data.energy.enable(AGORA);
  await data.energy.addWeight(70_000, AGORA, FUSO);
}

function modulos(): Promise<HTMLElement> {
  return screen.findByRole('region', { name: /módulos opcionais/i });
}

// ---------------------------------------------------------------------------
// Excluir dados dos módulos novos
// ---------------------------------------------------------------------------

const NOVOS: Array<{ rotulo: string; modulo: DataModule; preparar: () => Promise<void>; contar: () => Promise<number> }> = [
  { rotulo: 'Alimentação', modulo: 'nutrition', preparar: cadastrarAlimento, contar: () => db.foods.count() },
  { rotulo: 'Foco', modulo: 'focus', preparar: criarPlanoDeFoco, contar: () => db.focusPlans.count() },
  { rotulo: 'Ciclo', modulo: 'cycle', preparar: gravarCiclo, contar: () => db.cycleEntries.count() },
  { rotulo: 'Balanço', modulo: 'energy', preparar: gravarPeso, contar: () => db.weightLogs.count() },
];

describe('SettingsScreen — excluir dados dos módulos do corte 2 (H14)', () => {
  it('lista os botões de Alimentação, Foco, Ciclo e Balanço junto com os antigos', async () => {
    render(<Tela data={data} />);

    for (const nome of ['Água', 'Remédios', 'Treino', 'Alimentação', 'Foco', 'Ciclo', 'Balanço']) {
      expect(await screen.findByRole('button', { name: new RegExp(`^excluir dados de ${nome}$`, 'i') })).toBeTruthy();
    }
    expect(screen.getByRole('button', { name: /^excluir tudo$/i })).toBeTruthy();
  });

  for (const { rotulo, modulo, preparar, contar } of NOVOS) {
    it(`"Excluir dados de ${rotulo}" pede a confirmação existente; cancelar não apaga`, async () => {
      await preparar();
      const apagar = vi.spyOn(data.deletion, 'deleteModule');
      render(<Tela data={data} />);

      fireEvent.click(await screen.findByRole('button', { name: new RegExp(`^excluir dados de ${rotulo}$`, 'i') }));
      const confirmacao = await screen.findByRole('alertdialog');
      expect(confirmacao.textContent).toMatch(new RegExp(`excluir os dados de ${rotulo}\\?`, 'i'));
      fireEvent.click(within(confirmacao).getByRole('button', { name: /^cancelar$/i }));

      await waitFor(() => expect(screen.queryByRole('alertdialog')).toBeNull());
      expect(apagar).not.toHaveBeenCalled();
      expect(await contar()).toBeGreaterThan(0);
    });

    it(`confirmar "Excluir dados de ${rotulo}" chama deleteModule('${modulo}') e apaga os dados`, async () => {
      await preparar();
      const apagar = vi.spyOn(data.deletion, 'deleteModule');
      render(<Tela data={data} />);

      fireEvent.click(await screen.findByRole('button', { name: new RegExp(`^excluir dados de ${rotulo}$`, 'i') }));
      fireEvent.click(await screen.findByRole('button', { name: CONFIRMAR_EXCLUSAO }));

      await waitFor(() => expect(apagar).toHaveBeenCalledWith(modulo));
      expect(apagar).toHaveBeenCalledTimes(1);
      await waitFor(async () => expect(await contar()).toBe(0));
      expect(await screen.findByText(new RegExp(`dados de ${rotulo} excluídos`, 'i'))).toBeTruthy();
    });
  }

  it('excluir os dados de Alimentação não mexe no Foco', async () => {
    await cadastrarAlimento();
    await criarPlanoDeFoco();
    render(<Tela data={data} />);

    fireEvent.click(await screen.findByRole('button', { name: /^excluir dados de alimentação$/i }));
    fireEvent.click(await screen.findByRole('button', { name: CONFIRMAR_EXCLUSAO }));

    await waitFor(async () => expect(await db.foods.count()).toBe(0));
    expect(await db.focusPlans.count()).toBe(1);
  });

  it('excluir os dados de Ciclo desliga o módulo e avisa a casca', async () => {
    await gravarCiclo();
    const onModulesChanged = vi.fn();
    render(<Tela data={data} onModulesChanged={onModulesChanged} />);

    fireEvent.click(await screen.findByRole('button', { name: /^excluir dados de ciclo$/i }));
    fireEvent.click(await screen.findByRole('button', { name: CONFIRMAR_EXCLUSAO }));

    await waitFor(() => expect(onModulesChanged).toHaveBeenCalled());
    expect(await data.cycle.isEnabled()).toBe(false);
    const regiao = await modulos();
    expect(await within(regiao).findByRole('button', { name: /^ligar ciclo$/i })).toBeTruthy();
  });
});

// ---------------------------------------------------------------------------
// Módulos opcionais: ligar com consentimento
// ---------------------------------------------------------------------------

const OPCIONAIS = [
  {
    nome: 'Ciclo',
    explicacao: /não prevê/i,
    ligado: () => data.cycle.isEnabled(),
    consentido: () => data.consent.isActive('cycle', CYCLE_CONSENT_VERSION),
    escopo: 'cycle' as const,
  },
  {
    nome: 'Balanço',
    explicacao: /estimativa/i,
    ligado: () => data.energy.isEnabled(),
    consentido: () => data.consent.isActive('energy', ENERGY_CONSENT_VERSION),
    escopo: 'energy' as const,
  },
];

describe('SettingsScreen — módulos opcionais (H12, H15)', () => {
  it('mostra a seção com uma explicação de cada módulo e os botões de ligar', async () => {
    render(<Tela data={data} />);

    const regiao = await modulos();
    expect(within(regiao).getByRole('heading', { name: /módulos opcionais/i })).toBeTruthy();
    for (const { nome, explicacao } of OPCIONAIS) {
      expect(within(regiao).getByRole('button', { name: new RegExp(`^ligar ${nome}$`, 'i') })).toBeTruthy();
      expect(regiao.textContent).toMatch(explicacao);
    }
  });

  for (const { nome, ligado, consentido, escopo } of OPCIONAIS) {
    it(`"Ligar ${nome}" abre o diálogo de consentimento sem ligar nada ainda`, async () => {
      render(<Tela data={data} />);

      const regiao = await modulos();
      fireEvent.click(within(regiao).getByRole('button', { name: new RegExp(`^ligar ${nome}$`, 'i') }));

      const dialogo = await screen.findByRole('dialog', { name: new RegExp(nome, 'i') });
      expect(within(dialogo).getByRole('button', { name: /^aceitar e ligar$/i })).toBeTruthy();
      expect(within(dialogo).getByRole('button', { name: /^cancelar$/i })).toBeTruthy();
      expect(await ligado()).toBe(false);
      expect(await consentido()).toBe(false);
    });

    it(`aceitar liga o ${nome}, grava o consentimento e avisa a casca`, async () => {
      const onModulesChanged = vi.fn();
      render(<Tela data={data} onModulesChanged={onModulesChanged} />);

      const regiao = await modulos();
      fireEvent.click(within(regiao).getByRole('button', { name: new RegExp(`^ligar ${nome}$`, 'i') }));
      const dialogo = await screen.findByRole('dialog', { name: new RegExp(nome, 'i') });
      fireEvent.click(within(dialogo).getByRole('button', { name: /^aceitar e ligar$/i }));

      await waitFor(async () => expect(await ligado()).toBe(true));
      expect(await consentido()).toBe(true);
      const registros = await db.consentRecords.where('scope').equals(escopo).toArray();
      expect(registros).toHaveLength(1);
      await waitFor(() => expect(onModulesChanged).toHaveBeenCalledTimes(1));
      await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
      expect(await within(regiao).findByRole('button', { name: new RegExp(`^desligar ${nome}$`, 'i') })).toBeTruthy();
    });

    it(`cancelar o consentimento não liga o ${nome} nem grava nada`, async () => {
      const onModulesChanged = vi.fn();
      render(<Tela data={data} onModulesChanged={onModulesChanged} />);

      const regiao = await modulos();
      fireEvent.click(within(regiao).getByRole('button', { name: new RegExp(`^ligar ${nome}$`, 'i') }));
      const dialogo = await screen.findByRole('dialog', { name: new RegExp(nome, 'i') });
      fireEvent.click(within(dialogo).getByRole('button', { name: /^cancelar$/i }));

      await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
      expect(await ligado()).toBe(false);
      expect(await db.consentRecords.where('scope').equals(escopo).count()).toBe(0);
      expect(onModulesChanged).not.toHaveBeenCalled();
      expect(within(regiao).getByRole('button', { name: new RegExp(`^ligar ${nome}$`, 'i') })).toBeTruthy();
    });
  }

  it('ligar funciona sem a prop onModulesChanged', async () => {
    render(<Tela data={data} />);

    const regiao = await modulos();
    fireEvent.click(within(regiao).getByRole('button', { name: /^ligar ciclo$/i }));
    const dialogo = await screen.findByRole('dialog', { name: /ciclo/i });
    fireEvent.click(within(dialogo).getByRole('button', { name: /^aceitar e ligar$/i }));

    await waitFor(async () => expect(await data.cycle.isEnabled()).toBe(true));
    expect(screen.queryByRole('alert')).toBeNull();
  });
});

// ---------------------------------------------------------------------------
// Módulos opcionais: desligar não apaga
// ---------------------------------------------------------------------------

describe('SettingsScreen — desligar módulo opcional (H12, H15)', () => {
  it('Ciclo ligado mostra "Desligar Ciclo" e avisa que desligar não apaga os dados', async () => {
    await data.cycle.enable(AGORA);
    render(<Tela data={data} />);

    const regiao = await modulos();
    expect(await within(regiao).findByRole('button', { name: /^desligar ciclo$/i })).toBeTruthy();
    expect(within(regiao).queryByRole('button', { name: /^ligar ciclo$/i })).toBeNull();
    expect(regiao.textContent).toMatch(/não apaga/i);
  });

  it('desligar o Ciclo esconde o módulo sem apagar os registros e avisa a casca', async () => {
    await gravarCiclo();
    const onModulesChanged = vi.fn();
    render(<Tela data={data} onModulesChanged={onModulesChanged} />);

    const regiao = await modulos();
    fireEvent.click(await within(regiao).findByRole('button', { name: /^desligar ciclo$/i }));

    await waitFor(async () => expect(await data.cycle.isEnabled()).toBe(false));
    expect(await db.cycleEntries.count()).toBe(1);
    await waitFor(() => expect(onModulesChanged).toHaveBeenCalledTimes(1));
    expect(await within(regiao).findByRole('button', { name: /^ligar ciclo$/i })).toBeTruthy();
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('desligar o Balanço esconde o módulo sem apagar as pesagens e avisa a casca', async () => {
    await gravarPeso();
    const onModulesChanged = vi.fn();
    render(<Tela data={data} onModulesChanged={onModulesChanged} />);

    const regiao = await modulos();
    fireEvent.click(await within(regiao).findByRole('button', { name: /^desligar balanço$/i }));

    await waitFor(async () => expect(await data.energy.isEnabled()).toBe(false));
    expect(await db.weightLogs.count()).toBe(1);
    await waitFor(() => expect(onModulesChanged).toHaveBeenCalledTimes(1));
    expect(await within(regiao).findByRole('button', { name: /^ligar balanço$/i })).toBeTruthy();
  });

  it('ligar o Balanço não mexe no Ciclo', async () => {
    render(<Tela data={data} />);

    const regiao = await modulos();
    fireEvent.click(within(regiao).getByRole('button', { name: /^ligar balanço$/i }));
    const dialogo = await screen.findByRole('dialog', { name: /balanço/i });
    fireEvent.click(within(dialogo).getByRole('button', { name: /^aceitar e ligar$/i }));

    await waitFor(async () => expect(await data.energy.isEnabled()).toBe(true));
    expect(await data.cycle.isEnabled()).toBe(false);
    expect(within(regiao).getByRole('button', { name: /^ligar ciclo$/i })).toBeTruthy();
  });
});
