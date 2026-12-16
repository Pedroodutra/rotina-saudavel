// @vitest-environment happy-dom
import 'fake-indexeddb/auto';
import { cleanup, render, screen, waitFor } from '@testing-library/preact';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createDataLayer, type DataLayer } from '../../data';
import { RotinaDB } from '../../data/db';
import { deviceTimeZone, localToUtc } from '../../domain/time';
import { TRAINING_COMPLETED_XP, XP_RULES_VERSION, levelProgress, trainingRewardKey } from '../../domain/xp';
import { LevelScreen } from './level';

/*
 * Contrato de UI da tela de Nível (H13), fixado aqui para os devs:
 * - texto "Nível N" num elemento próprio (ex.: <p>Nível {n}</p>);
 * - texto "X XP no total" num elemento próprio;
 * - barra role="progressbar", aria-label "Progresso até o nível N+1",
 *   aria-valuemin = limiar do nível atual, aria-valuemax = limiar do próximo,
 *   aria-valuenow = XP total;
 * - texto "Faltam Y XP para o nível N+1";
 * - "P% dos planos da semana cumpridos" (oculto quando o % é null: nenhum "%" na tela);
 * - nada de sequência/streak/"perdeu"/culpa;
 * - erro de carga com role="alert".
 */

// Quarta-feira, 16/12/2026, meio-dia no fuso do aparelho.
const HOJE = '2026-12-16';
const FUSO = deviceTimeZone();
const AGORA = localToUtc(HOJE, '12:00', FUSO).utc;

let db: RotinaDB;
let data: DataLayer;

beforeEach(async () => {
  // Só o relógio (Date) é falso: o IndexedDB continua assíncrono de verdade.
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date(AGORA));
  db = new RotinaDB(`teste-nivel-${crypto.randomUUID()}`);
  data = createDataLayer(db);
  await data.cipher.init();
  await data.profile.confirmAdult('2026-12-01T12:00:00.000Z');
});

afterEach(async () => {
  cleanup();
  vi.restoreAllMocks();
  vi.useRealTimers();
  await db.delete();
});

/** Lança um award de treino de 40 XP por ocorrência. */
async function premiarTreinos(quantidade: number): Promise<void> {
  for (let i = 0; i < quantidade; i += 1) {
    await data.xp.award(
      {
        rewardKey: trainingRewardKey(`occ-${i}`),
        module: 'training',
        activityRefId: 'plano-abc',
        sourceRef: `sessao-${i}`,
        localDate: HOJE,
        xpAmount: TRAINING_COMPLETED_XP,
        ruleId: XP_RULES_VERSION,
      },
      AGORA,
    );
  }
}

async function premiarFoco(sessionId: string, xpAmount: number): Promise<void> {
  await data.xp.award(
    {
      rewardKey: `focus:session:${sessionId}`,
      module: 'focus',
      activityRefId: 'plano-leitura',
      sourceRef: sessionId,
      localDate: HOJE,
      xpAmount,
      ruleId: XP_RULES_VERSION,
    },
    AGORA,
  );
}

async function barra(): Promise<HTMLElement> {
  return screen.findByRole('progressbar', { name: /progresso até o nível/i });
}

describe('LevelScreen — nível, XP total e progresso (H13)', () => {
  it('sem XP: nível 1, 0 XP e barra de 0 a 100', async () => {
    render(<LevelScreen data={data} />);

    expect(await screen.findByText(/^nível 1$/i)).toBeTruthy();
    expect(screen.getByText(/^0 XP no total$/i)).toBeTruthy();
    const progresso = await screen.findByRole('progressbar', { name: /progresso até o nível 2/i });
    expect(progresso.getAttribute('aria-valuemin')).toBe('0');
    expect(progresso.getAttribute('aria-valuemax')).toBe('100');
    expect(progresso.getAttribute('aria-valuenow')).toBe('0');
    expect(screen.getByText(/faltam 100 XP para o nível 2/i)).toBeTruthy();
  });

  it('com 120 XP: nível 2, barra entre 100 e 282 e quanto falta para o nível 3', async () => {
    await premiarTreinos(3); // 120 XP
    render(<LevelScreen data={data} />);

    expect(await screen.findByText(/^nível 2$/i)).toBeTruthy();
    expect(screen.getByText(/^120 XP no total$/i)).toBeTruthy();
    const progresso = await screen.findByRole('progressbar', { name: /progresso até o nível 3/i });
    expect(progresso.getAttribute('aria-valuemin')).toBe('100');
    expect(progresso.getAttribute('aria-valuemax')).toBe('282');
    expect(progresso.getAttribute('aria-valuenow')).toBe('120');
    expect(screen.getByText(/faltam 162 XP para o nível 3/i)).toBeTruthy();
  });

  it('exatamente no limiar (100 XP) já é nível 2, com a barra no início', async () => {
    await premiarTreinos(2); // 80 XP
    await premiarFoco('s1', 12); // 92
    await premiarFoco('s2', 8); // 100
    render(<LevelScreen data={data} />);

    expect(await screen.findByText(/^nível 2$/i)).toBeTruthy();
    expect(screen.getByText(/^100 XP no total$/i)).toBeTruthy();
    const progresso = await barra();
    expect(progresso.getAttribute('aria-valuenow')).toBe('100');
    expect(progresso.getAttribute('aria-valuemin')).toBe('100');
  });

  it('o XP total é o líquido do livro-razão (estornos descontam)', async () => {
    await premiarTreinos(3); // 120 XP
    await data.xp.reverse(trainingRewardKey('occ-0'), AGORA); // 80 XP
    render(<LevelScreen data={data} />);

    expect(await screen.findByText(/^nível 1$/i)).toBeTruthy();
    expect(screen.getByText(/^80 XP no total$/i)).toBeTruthy();
    expect((await barra()).getAttribute('aria-valuenow')).toBe('80');
  });

  it('pede o resumo do dia de hoje (fuso do aparelho)', async () => {
    const espiao = vi.spyOn(data.xp, 'summary');
    render(<LevelScreen data={data} />);

    await screen.findByText(/^nível 1$/i);
    expect(espiao).toHaveBeenCalledWith(HOJE);
  });
});

describe('LevelScreen — % semanal de planos cumpridos (H13)', () => {
  it('mostra o % semanal quando há planos', async () => {
    vi.spyOn(data.xp, 'summary').mockResolvedValue({ level: levelProgress(120), weeklyAdherencePercent: 75 });
    render(<LevelScreen data={data} />);

    expect(await screen.findByText(/75% dos planos da semana cumpridos/i)).toBeTruthy();
  });

  it('mostra 0% quando há planos e nada foi cumprido (sem tom de cobrança)', async () => {
    vi.spyOn(data.xp, 'summary').mockResolvedValue({ level: levelProgress(0), weeklyAdherencePercent: 0 });
    render(<LevelScreen data={data} />);

    expect(await screen.findByText(/0% dos planos da semana cumpridos/i)).toBeTruthy();
    expect(document.body.textContent ?? '').not.toMatch(/perdeu|perdido|falhou|fracass|atrasad|culpa/i);
  });

  it('esconde o % semanal quando ele é null (nada planejado)', async () => {
    // Sem planos de treino nem de foco: o resumo real devolve null.
    render(<LevelScreen data={data} />);

    await screen.findByText(/^nível 1$/i);
    await barra();
    expect(screen.queryByText(/planos da semana/i)).toBeNull();
    expect(document.body.textContent ?? '').not.toMatch(/%/);
  });
});

describe('LevelScreen — sem sequência punitiva (H13)', () => {
  it('não fala de sequência, streak, dias seguidos nem de perder nível ou XP', async () => {
    await premiarTreinos(3);
    vi.spyOn(data.xp, 'summary').mockResolvedValue({ level: levelProgress(120), weeklyAdherencePercent: 50 });
    render(<LevelScreen data={data} />);

    await screen.findByText(/^nível 2$/i);
    const texto = document.body.textContent ?? '';
    expect(texto).not.toMatch(/sequência|streak|dias seguidos|ofensiva/i);
    expect(texto).not.toMatch(/perdeu|perder|perdido|vai cair|culpa|não desista/i);
  });
});

describe('LevelScreen — erros', () => {
  it('mostra o erro com role="alert" quando o resumo falha', async () => {
    vi.spyOn(data.xp, 'summary').mockRejectedValue(new Error('banco indisponível'));
    render(<LevelScreen data={data} />);

    const alerta = await screen.findByRole('alert');
    expect(alerta.textContent).toMatch(/\S/);
    await waitFor(() => expect(screen.queryByRole('progressbar')).toBeNull());
  });
});
