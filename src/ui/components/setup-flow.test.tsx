// @vitest-environment happy-dom
import 'fake-indexeddb/auto';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/preact';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createDataLayer, type DataLayer } from '../../data';
import { RotinaDB } from '../../data/db';
import { deviceTimeZone, localToUtc } from '../../domain/time';
import type { LocalDate } from '../../domain/types';
import { SetupFlow } from './setup-flow';

/**
 * T-308 (H17, D3-5): cadastro inicial, componente.
 * Contrato de UI assumido:
 * - Um passo por vez, na ordem altura → ano de nascimento → peso → sexo → atividade,
 *   cada um com um título `h2` (que recebe o foco ao entrar no passo), o campo com
 *   rótulo e os botões "Continuar" e "Pular".
 *   Rótulos (os mesmos da tela Balanço): "Altura (cm)", "Ano de nascimento",
 *   "Peso (kg)" (aceita vírgula), "Sexo usado na fórmula" (Feminino/Masculino) e
 *   "Nível de atividade do dia a dia" (Sentada… / Em pé ou andando / Trabalho físico).
 *   Sexo e atividade podem ser rádios ou um <select> com esses rótulos.
 * - Valor inválido + "Continuar" ⇒ erro (role alert) ao lado do campo
 *   (`aria-invalid` + `aria-describedby`), e o passo não avança. "Pular" avança e
 *   descarta o que foi digitado naquele passo.
 * - Último passo: explica o Balanço (estimativa, de onde vem, dados só no aparelho)
 *   e pede o consentimento, com "Ligar o Balanço" em destaque (`btn--primary`) e uma
 *   saída ("Agora não"/"Não ligar"/"Pular").
 * - Nada é gravado antes de "Ligar o Balanço". Ligar ⇒ `enableWithMeasures` e
 *   `onDone('enabled')`; recusar ⇒ `onDone('skipped')` e nada gravado.
 * - Nenhum `h1` (o fluxo vive dentro da casca, D3-14).
 */

// Quarta-feira, 16/12/2026, meio-dia no fuso do aparelho.
const HOJE: LocalDate = '2026-12-16';
const FUSO = deviceTimeZone();
const AGORA = localToUtc(HOJE, '12:00', FUSO).utc;

let db: RotinaDB;
let data: DataLayer;

beforeEach(async () => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date(AGORA));
  db = new RotinaDB(`teste-cadastro-${crypto.randomUUID()}`);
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

// ---- ajudantes ----------------------------------------------------------------

function montar(onDone = vi.fn()) {
  render(<SetupFlow data={data} onDone={onDone} />);
  return onDone;
}

function preencher(campo: HTMLElement, valor: string): void {
  (campo as HTMLInputElement).value = valor;
  fireEvent.input(campo);
  fireEvent.change(campo);
}

/** Escolhe a opção pelo texto, seja um grupo de rádios, seja um <select>. */
function escolher(rotulo: RegExp, opcao: RegExp): void {
  const radio = screen.queryByRole('radio', { name: opcao });
  if (radio) {
    fireEvent.click(radio);
    fireEvent.change(radio);
    return;
  }
  const select = screen.getByLabelText(rotulo) as HTMLSelectElement;
  const option = Array.from(select.options).find((o) => opcao.test(o.textContent ?? ''));
  if (!option) throw new Error(`opção ${String(opcao)} não encontrada`);
  preencher(select, option.value);
}

async function titulo(nome: RegExp): Promise<HTMLElement> {
  return screen.findByRole('heading', { level: 2, name: nome });
}

function continuar(): void {
  fireEvent.click(screen.getByRole('button', { name: /^continuar$/i }));
}

function pular(): void {
  fireEvent.click(screen.getByRole('button', { name: /^pular$/i }));
}

async function passoAltura(valor = '170'): Promise<void> {
  await titulo(/altura/i);
  preencher(screen.getByLabelText(/altura \(cm\)/i), valor);
  continuar();
}

async function passoAno(valor = '1990'): Promise<void> {
  await titulo(/ano de nascimento/i);
  preencher(screen.getByLabelText(/ano de nascimento/i), valor);
  continuar();
}

async function passoPeso(valor = '72,5'): Promise<void> {
  await titulo(/peso/i);
  preencher(screen.getByLabelText(/peso \(kg\)/i), valor);
  continuar();
}

async function passoSexo(): Promise<void> {
  await titulo(/sexo/i);
  escolher(/sexo usado na fórmula/i, /feminino/i);
  continuar();
}

async function passoAtividade(): Promise<void> {
  await titulo(/atividade/i);
  escolher(/nível de atividade/i, /sentada/i);
  continuar();
}

async function cincoMedidas(): Promise<void> {
  await passoAltura();
  await passoAno();
  await passoPeso();
  await passoSexo();
  await passoAtividade();
}

async function telaDoBalanco(): Promise<HTMLElement> {
  return screen.findByRole('button', { name: /^ligar o balanço$/i });
}

function botaoRecusar(): HTMLElement {
  return screen.getByRole('button', { name: /agora não|não ligar|pular/i });
}

async function nadaGravado(): Promise<void> {
  expect(await db.consentRecords.count()).toBe(0);
  expect(await db.energyProfiles.count()).toBe(0);
  expect(await db.weightLogs.count()).toBe(0);
  expect((await db.profile.get('singleton'))?.energyEnabled).not.toBe(true);
}

// ---- passos -------------------------------------------------------------------

describe('SetupFlow: uma tela por medida', () => {
  it('começa pela altura, com o campo "Altura (cm)"', async () => {
    montar();
    expect(await titulo(/altura/i)).toBeTruthy();
    expect(screen.getByLabelText(/altura \(cm\)/i)).toBeTruthy();
  });

  it('mostra uma medida por vez: na altura não há campo de peso', async () => {
    montar();
    await titulo(/altura/i);
    expect(screen.queryByLabelText(/peso \(kg\)/i)).toBeNull();
    expect(screen.queryByLabelText(/ano de nascimento/i)).toBeNull();
  });

  it('cada passo tem "Continuar" e "Pular"', async () => {
    montar();
    await titulo(/altura/i);
    expect(screen.getByRole('button', { name: /^continuar$/i })).toBeTruthy();
    expect(screen.getByRole('button', { name: /^pular$/i })).toBeTruthy();
  });

  it('segue a ordem altura → ano → peso → sexo → atividade → Balanço', async () => {
    montar();
    await passoAltura();
    await passoAno();
    await passoPeso();
    await passoSexo();
    await passoAtividade();
    expect(await telaDoBalanco()).toBeTruthy();
  });

  it('o passo do sexo oferece Feminino e Masculino', async () => {
    montar();
    await passoAltura();
    await passoAno();
    await passoPeso();
    await titulo(/sexo/i);
    expect(screen.getByText(/feminino/i)).toBeTruthy();
    expect(screen.getByText(/masculino/i)).toBeTruthy();
  });

  it('o passo da atividade oferece os 3 níveis', async () => {
    montar();
    await passoAltura();
    await passoAno();
    await passoPeso();
    await passoSexo();
    await titulo(/atividade/i);
    expect(screen.getByText(/sentada/i)).toBeTruthy();
    expect(screen.getByText(/em pé ou andando/i)).toBeTruthy();
    expect(screen.getByText(/trabalho físico/i)).toBeTruthy();
  });

  it('"Pular" em todos os passos chega ao Balanço sem erro', async () => {
    montar();
    for (const nome of [/altura/i, /ano de nascimento/i, /peso/i, /sexo/i, /atividade/i]) {
      await titulo(nome);
      pular();
    }
    expect(await telaDoBalanco()).toBeTruthy();
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it('nenhum h1 é desenhado (o fluxo fica dentro da casca)', async () => {
    montar();
    await titulo(/altura/i);
    expect(screen.queryAllByRole('heading', { level: 1 })).toHaveLength(0);
    await cincoMedidasDepoisDaAltura();
    await telaDoBalanco();
    expect(screen.queryAllByRole('heading', { level: 1 })).toHaveLength(0);
  });
});

/** Continua da tela da altura já aberta. */
async function cincoMedidasDepoisDaAltura(): Promise<void> {
  preencher(screen.getByLabelText(/altura \(cm\)/i), '170');
  continuar();
  await passoAno();
  await passoPeso();
  await passoSexo();
  await passoAtividade();
}

describe('SetupFlow: foco e erros', () => {
  it('ao avançar, o foco vai para o título do passo novo', async () => {
    montar();
    await passoAltura();
    const t = await titulo(/ano de nascimento/i);
    await waitFor(() => expect(document.activeElement).toBe(t));
  });

  it('ao pular, o foco também vai para o título do passo novo', async () => {
    montar();
    await titulo(/altura/i);
    pular();
    const t = await titulo(/ano de nascimento/i);
    await waitFor(() => expect(document.activeElement).toBe(t));
  });

  it('na tela do Balanço, o foco vai para o título dela', async () => {
    montar();
    await cincoMedidas();
    await telaDoBalanco();
    const t = await titulo(/balanço/i);
    await waitFor(() => expect(document.activeElement).toBe(t));
  });

  it('altura fora dos limites (300 cm) ⇒ erro ao lado do campo e não avança', async () => {
    montar();
    await passoAltura('300');
    const alerta = await screen.findByRole('alert');
    expect(alerta.textContent ?? '').toMatch(/altura/i);
    const campo = screen.getByLabelText(/altura \(cm\)/i);
    expect(campo.getAttribute('aria-invalid')).toBe('true');
    expect((campo.getAttribute('aria-describedby') ?? '').split(/\s+/)).toContain(alerta.id);
    expect(screen.queryByRole('heading', { name: /ano de nascimento/i })).toBeNull();
  });

  it('ano de nascimento fora dos limites (1800) ⇒ erro e não avança', async () => {
    montar();
    await passoAltura();
    await passoAno('1800');
    const alerta = await screen.findByRole('alert');
    expect(alerta.textContent ?? '').toMatch(/ano/i);
    expect(screen.getByLabelText(/ano de nascimento/i).getAttribute('aria-invalid')).toBe('true');
    expect(screen.queryByLabelText(/peso \(kg\)/i)).toBeNull();
  });

  it('peso fora dos limites (10 kg) ⇒ erro e não avança', async () => {
    montar();
    await passoAltura();
    await passoAno();
    await passoPeso('10');
    const alerta = await screen.findByRole('alert');
    expect(alerta.textContent ?? '').toMatch(/peso/i);
    expect(screen.queryByRole('heading', { name: /sexo/i })).toBeNull();
  });

  it('corrigir o valor tira o erro e avança', async () => {
    montar();
    await passoAltura('300');
    await screen.findByRole('alert');
    preencher(screen.getByLabelText(/altura \(cm\)/i), '170');
    continuar();
    expect(await titulo(/ano de nascimento/i)).toBeTruthy();
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it('"Pular" num campo com valor inválido avança sem erro', async () => {
    montar();
    await titulo(/altura/i);
    preencher(screen.getByLabelText(/altura \(cm\)/i), '300');
    pular();
    expect(await titulo(/ano de nascimento/i)).toBeTruthy();
    expect(screen.queryByRole('alert')).toBeNull();
  });
});

describe('SetupFlow: tela do Balanço e consentimento', () => {
  it('explica a estimativa, de onde ela vem e que os dados ficam só no aparelho', async () => {
    montar();
    await cincoMedidas();
    await telaDoBalanco();
    const texto = document.body.textContent ?? '';
    expect(texto).toMatch(/estimativa/i);
    expect(texto).toMatch(/fórmula/i);
    expect(texto).toMatch(/aparelho/i);
  });

  it('"Ligar o Balanço" está em destaque (botão principal)', async () => {
    montar();
    await cincoMedidas();
    expect((await telaDoBalanco()).className).toMatch(/btn--primary/);
  });

  it('há uma saída que não liga o Balanço', async () => {
    montar();
    await cincoMedidas();
    await telaDoBalanco();
    expect(botaoRecusar()).toBeTruthy();
  });

  it('nada é gravado antes de "Ligar o Balanço", mesmo com as 5 medidas preenchidas', async () => {
    montar();
    await cincoMedidas();
    await telaDoBalanco();
    await nadaGravado();
  });
});

describe('SetupFlow: ligar o Balanço', () => {
  it('aceite H17: com as 5 medidas, "Ligar o Balanço" ⇒ onDone("enabled")', async () => {
    const onDone = montar();
    await cincoMedidas();
    fireEvent.click(await telaDoBalanco());
    await waitFor(() => expect(onDone).toHaveBeenCalledWith('enabled'));
    expect(onDone).toHaveBeenCalledTimes(1);
  });

  it('aceite H17: depois de ligar, o Balanço está ligado e o dia já tem estimativa, sem nada faltando', async () => {
    const onDone = montar();
    await cincoMedidas();
    fireEvent.click(await telaDoBalanco());
    await waitFor(() => expect(onDone).toHaveBeenCalled());
    expect(await data.energy.isEnabled()).toBe(true);
    const dia = await data.energy.day(HOJE);
    expect(dia.estimate.ok).toBe(true);
  });

  it('o peso digitado com vírgula (72,5) é gravado como 72.500 g', async () => {
    const onDone = montar();
    await cincoMedidas();
    fireEvent.click(await telaDoBalanco());
    await waitFor(() => expect(onDone).toHaveBeenCalled());
    expect((await data.energy.listWeights()).map((w) => w.weightGrams)).toEqual([72_500]);
  });

  it('as medidas gravadas são as informadas (altura, ano, sexo e atividade)', async () => {
    const onDone = montar();
    await cincoMedidas();
    fireEvent.click(await telaDoBalanco());
    await waitFor(() => expect(onDone).toHaveBeenCalled());
    expect(await data.energy.currentProfile(HOJE)).toMatchObject({
      heightCm: 170,
      birthYear: 1990,
      sex: 'female',
      activityLevel: 'mostly_sitting',
    });
  });

  it('medida pulada não é gravada: pular a altura ⇒ a estimativa pede só a altura', async () => {
    const onDone = montar();
    await titulo(/altura/i);
    pular();
    await passoAno();
    await passoPeso();
    await passoSexo();
    await passoAtividade();
    fireEvent.click(await telaDoBalanco());
    await waitFor(() => expect(onDone).toHaveBeenCalledWith('enabled'));
    const { estimate } = await data.energy.day(HOJE);
    expect(estimate.ok).toBe(false);
    if (!estimate.ok) expect(estimate.missing).toEqual(['height']);
  });

  it('tudo pulado e "Ligar o Balanço" ⇒ liga, sem pesagem gravada', async () => {
    const onDone = montar();
    for (const nome of [/altura/i, /ano de nascimento/i, /peso/i, /sexo/i, /atividade/i]) {
      await titulo(nome);
      pular();
    }
    fireEvent.click(await telaDoBalanco());
    await waitFor(() => expect(onDone).toHaveBeenCalledWith('enabled'));
    expect(await data.energy.isEnabled()).toBe(true);
    expect(await db.weightLogs.count()).toBe(0);
  });

  it('dois toques em "Ligar o Balanço" gravam um único consentimento', async () => {
    const onDone = montar();
    await cincoMedidas();
    const botao = await telaDoBalanco();
    fireEvent.click(botao);
    fireEvent.click(botao);
    await waitFor(() => expect(onDone).toHaveBeenCalled());
    await new Promise((r) => setTimeout(r, 50));
    expect(await db.consentRecords.count()).toBe(1);
    expect(await db.weightLogs.count()).toBe(1);
    expect(onDone).toHaveBeenCalledTimes(1);
  });

  it('falha ao gravar ⇒ mostra o erro, continua na tela e não chama onDone', async () => {
    vi.spyOn(data.energy, 'enableWithMeasures').mockRejectedValue(new Error('falha injetada'));
    const onDone = montar();
    await cincoMedidas();
    fireEvent.click(await telaDoBalanco());
    expect(await screen.findByRole('alert')).toBeTruthy();
    expect(screen.getByRole('button', { name: /^ligar o balanço$/i })).toBeTruthy();
    expect(onDone).not.toHaveBeenCalled();
  });
});

describe('SetupFlow: recusar', () => {
  it('recusar ⇒ onDone("skipped")', async () => {
    const onDone = montar();
    await cincoMedidas();
    await telaDoBalanco();
    fireEvent.click(botaoRecusar());
    await waitFor(() => expect(onDone).toHaveBeenCalledWith('skipped'));
    expect(onDone).toHaveBeenCalledTimes(1);
  });

  it('recusar ⇒ nenhuma medida, consentimento ou pesagem gravados', async () => {
    const onDone = montar();
    await cincoMedidas();
    await telaDoBalanco();
    fireEvent.click(botaoRecusar());
    await waitFor(() => expect(onDone).toHaveBeenCalled());
    await nadaGravado();
  });

  it('a tela diz que, sem ligar, as medidas não ficam gravadas', async () => {
    montar();
    await cincoMedidas();
    await telaDoBalanco();
    expect(document.body.textContent ?? '').toMatch(/não (ficam|são|serão) gravad|nada (é|será) gravado|não guarda/i);
  });
});
