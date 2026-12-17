// @vitest-environment happy-dom
import 'fake-indexeddb/auto';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/preact';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createDataLayer, type DataLayer } from '../../data';
import { RotinaDB } from '../../data/db';
import { deviceTimeZone, localToUtc } from '../../domain/time';
import { MealScheduleForm } from './meal-schedule-form';

/**
 * Revisão da onda 5 (T-320): foco e acessibilidade no formulário de horário.
 * - Depois de "Adicionar à refeição" na porção, o foco volta para "Buscar alimento".
 * - Depois de "Remover lembrete N", o foco vai para o campo do lembrete anterior
 *   (N − 1) ou, removendo o primeiro, para "Adicionar lembrete".
 * - Lembretes com erro ficam `aria-invalid="true"` e apontam (`aria-describedby`)
 *   para a mensagem de erro; os válidos, não.
 */

const FUSO = deviceTimeZone();
const AGORA = localToUtc('2026-12-16', '10:00', FUSO).utc;

let db: RotinaDB;
let data: DataLayer;

beforeEach(async () => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date(AGORA));
  db = new RotinaDB(`teste-horario-rev5-${crypto.randomUUID()}`);
  data = createDataLayer(db);
  await data.cipher.init();
  await data.profile.confirmAdult('2026-12-01T12:00:00.000Z');
  await db.profile.update('singleton', { timeZoneId: FUSO });
});

afterEach(async () => {
  cleanup();
  vi.restoreAllMocks();
  vi.useRealTimers();
  await db.delete();
  await data.eventQueue.delete();
});

function montar(): void {
  render(<MealScheduleForm data={data} onSaved={vi.fn()} onCancel={vi.fn()} />);
}

function formulario(): Promise<HTMLElement> {
  return screen.findByRole('form', { name: /horário de refeição/i });
}

function preencher(campo: HTMLElement, valor: string): void {
  (campo as HTMLInputElement).value = valor;
  fireEvent.input(campo);
  fireEvent.change(campo);
}

function grupoLembretes(f: HTMLElement): HTMLElement {
  return within(f).getByRole('group', { name: /lembretes do calendário/i });
}

describe('revisão 5: foco depois da porção', () => {
  it('"Adicionar à refeição" devolve o foco para "Buscar alimento"', async () => {
    montar();
    const f = await formulario();
    preencher(await within(f).findByLabelText(/buscar alimento/i), 'arroz');
    fireEvent.click(await within(f).findByRole('button', { name: /^Arroz, tipo 1, cozido/i }));
    preencher(await within(f).findByLabelText(/^quantidade em gramas/i), '100');
    fireEvent.click(within(f).getByRole('button', { name: /adicionar à refeição/i }));
    await within(f).findByRole('list', { name: /itens planejados/i });
    await waitFor(() => expect(document.activeElement).toBe(within(f).getByLabelText(/buscar alimento/i)));
  });
});

describe('revisão 5: foco depois de remover um lembrete', () => {
  it('remover o lembrete 3 leva o foco para o lembrete 2', async () => {
    montar();
    const f = await formulario();
    fireEvent.click(within(grupoLembretes(f)).getByRole('button', { name: 'Remover lembrete 3' }));
    await waitFor(() => expect(document.activeElement).toBe(within(grupoLembretes(f)).getByLabelText(/^lembrete 2 /i)));
  });

  it('remover o lembrete 1 leva o foco para "Adicionar lembrete"', async () => {
    montar();
    const f = await formulario();
    fireEvent.click(within(grupoLembretes(f)).getByRole('button', { name: 'Remover lembrete 1' }));
    await waitFor(() => expect(document.activeElement).toBe(within(grupoLembretes(f)).getByRole('button', { name: 'Adicionar lembrete' })));
  });
});

describe('revisão 5: lembretes com erro', () => {
  it('lembrete inválido fica aria-invalid e aponta para a mensagem; os outros, não', async () => {
    montar();
    const f = await formulario();
    preencher(within(grupoLembretes(f)).getByLabelText(/^lembrete 2 /i), 'abc');
    fireEvent.click(within(f).getByRole('button', { name: /salvar horário/i }));
    const erro = await within(grupoLembretes(f)).findByText(/número inteiro de minutos/i);
    const campo2 = within(grupoLembretes(f)).getByLabelText(/^lembrete 2 /i);
    expect(campo2.getAttribute('aria-invalid')).toBe('true');
    expect(erro.id).not.toBe('');
    expect(campo2.getAttribute('aria-describedby')?.split(' ')).toContain(erro.id);
    const campo1 = within(grupoLembretes(f)).getByLabelText(/^lembrete 1 /i);
    expect(campo1.getAttribute('aria-invalid')).toBeNull();
  });

  it('lembretes repetidos: os dois ficam aria-invalid', async () => {
    montar();
    const f = await formulario();
    preencher(within(grupoLembretes(f)).getByLabelText(/^lembrete 3 /i), '15');
    fireEvent.click(within(f).getByRole('button', { name: /salvar horário/i }));
    const erro = await within(grupoLembretes(f)).findByText(/mesmos minutos/i);
    const estados = [1, 2, 3].map((n) => within(grupoLembretes(f)).getByLabelText(new RegExp(`^lembrete ${n} `, 'i')));
    expect(estados.map((c) => c.getAttribute('aria-invalid'))).toEqual(['true', null, 'true']);
    expect(estados[0]?.getAttribute('aria-describedby')?.split(' ')).toContain(erro.id);
  });
});
