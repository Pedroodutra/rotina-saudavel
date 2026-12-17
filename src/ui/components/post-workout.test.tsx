// @vitest-environment happy-dom
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/preact';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { WeightCondition } from '../../domain/energy';
import { PostWorkout } from './post-workout';

/**
 * T-316 (H24): fim do treino, componente.
 * Contrato de UI assumido:
 * - Uma região (não um diálogo) "Fim do treino", com o título `h2` (tabindex -1) que
 *   recebe o foco ao aparecer.
 * - Grupo "Quanto de água você bebeu no treino?": botões "250 ml", "500 ml", "750 ml" e
 *   "1 L"; campo "Outra quantidade (ml)" com "Somar"; e "Pular". A quantidade livre é um
 *   inteiro de ml > 0; outro valor mostra um aviso (`alert`) e não chama `onWater`.
 *   A pergunta é respondida uma vez só (toque duplo não soma duas vezes).
 * - Grupo "Você se pesou hoje?" (só com `askWeighIn`): campo "Peso (kg)" com vírgula
 *   (78,4), escolha da condição ("em jejum", "depois do treino", "outro horário"),
 *   "Salvar pesagem" e "Pular". Peso entre 20 e 400 kg (os limites da tela de Balanço)
 *   e condição obrigatória (sem escolha prévia, para não gravar a condição errada).
 *   `onWeighIn` recebe gramas inteiros e a condição do domínio.
 * - `onDone` só quando as perguntas mostradas foram respondidas ou puladas.
 * - Os testes não dependem de as duas perguntas aparecerem juntas ou uma depois da
 *   outra: a pesagem é procurada depois de responder a água.
 */

afterEach(() => {
  cleanup();
});

function montar(askWeighIn = true) {
  const onWater = vi.fn<(amountMl: number) => void>();
  const onWeighIn = vi.fn<(weightGrams: number, condition: WeightCondition) => void>();
  const onDone = vi.fn<() => void>();
  render(<PostWorkout askWeighIn={askWeighIn} onWater={onWater} onWeighIn={onWeighIn} onDone={onDone} />);
  return { onWater, onWeighIn, onDone };
}

function preencher(campo: HTMLElement, valor: string): void {
  (campo as HTMLInputElement).value = valor;
  fireEvent.input(campo);
  fireEvent.change(campo);
}

function regiao(): Promise<HTMLElement> {
  return screen.findByRole('region', { name: /fim do treino/i });
}

async function grupoAgua(): Promise<HTMLElement> {
  return within(await regiao()).findByRole('group', { name: /quanto de água você bebeu no treino/i });
}

async function grupoPeso(): Promise<HTMLElement> {
  return within(await regiao()).findByRole('group', { name: /você se pesou hoje/i });
}

async function pularAgua(): Promise<void> {
  fireEvent.click(within(await grupoAgua()).getByRole('button', { name: /^pular/i }));
}

function marcar(grupo: HTMLElement, condicao: RegExp): void {
  fireEvent.click(within(grupo).getByRole('radio', { name: condicao }));
}

describe('PostWorkout: a região', () => {
  it('é uma região "Fim do treino", não um diálogo', async () => {
    montar();
    expect(await regiao()).toBeTruthy();
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('leva o foco para o título "Fim do treino" (h2, tabindex -1)', async () => {
    montar();
    const titulo = within(await regiao()).getByRole('heading', { level: 2, name: /fim do treino/i });
    await waitFor(() => expect(document.activeElement).toBe(titulo));
    expect(titulo.getAttribute('tabindex')).toBe('-1');
  });

  it('não usa h1 (a tela de Treino já tem o seu)', async () => {
    montar();
    await regiao();
    expect(screen.queryAllByRole('heading', { level: 1 })).toHaveLength(0);
  });
});

describe('PostWorkout: água no treino', () => {
  it('pergunta "Quanto de água você bebeu no treino?"', async () => {
    montar();
    expect(await grupoAgua()).toBeTruthy();
  });

  it.each([
    ['250 ml', 250],
    ['500 ml', 500],
    ['750 ml', 750],
    ['1 L', 1000],
  ])('o atalho "%s" chama onWater(%i)', async (rotulo, ml) => {
    const { onWater } = montar();
    fireEvent.click(within(await grupoAgua()).getByRole('button', { name: new RegExp(`^${rotulo}$`, 'i') }));
    expect(onWater).toHaveBeenCalledTimes(1);
    expect(onWater).toHaveBeenCalledWith(ml);
  });

  it('campo livre: 330 e "Somar" chama onWater(330)', async () => {
    const { onWater } = montar();
    const g = await grupoAgua();
    preencher(within(g).getByLabelText(/outra quantidade/i), '330');
    fireEvent.click(within(g).getByRole('button', { name: /^somar/i }));
    expect(onWater).toHaveBeenCalledWith(330);
  });

  it.each(['0', '-100', '2,5', '', 'abc'])('campo livre com "%s" ⇒ aviso e onWater não é chamado', async (valor) => {
    const { onWater } = montar();
    const g = await grupoAgua();
    preencher(within(g).getByLabelText(/outra quantidade/i), valor);
    fireEvent.click(within(g).getByRole('button', { name: /^somar/i }));
    expect(await within(await regiao()).findByRole('alert')).toBeTruthy();
    expect(onWater).not.toHaveBeenCalled();
  });

  it('"Pular" não registra água', async () => {
    const { onWater } = montar();
    await pularAgua();
    expect(onWater).not.toHaveBeenCalled();
  });

  it('a pergunta é respondida uma vez: tocar "500 ml" duas vezes soma uma vez', async () => {
    const { onWater } = montar();
    const botao = within(await grupoAgua()).getByRole('button', { name: /^500 ml$/i });
    fireEvent.click(botao);
    fireEvent.click(botao);
    expect(onWater).toHaveBeenCalledTimes(1);
  });
});

describe('PostWorkout: "Você se pesou hoje?"', () => {
  it('sem askWeighIn, a pergunta de pesagem não aparece', async () => {
    const { onDone } = montar(false);
    await pularAgua();
    await waitFor(() => expect(onDone).toHaveBeenCalled());
    expect(screen.queryByRole('group', { name: /você se pesou hoje/i })).toBeNull();
  });

  it('com askWeighIn, a pergunta aparece com o campo de peso', async () => {
    montar();
    await pularAgua();
    expect(within(await grupoPeso()).getByLabelText(/^peso \(kg\)/i)).toBeTruthy();
  });

  it('oferece as três condições: "em jejum", "depois do treino", "outro horário"', async () => {
    montar();
    await pularAgua();
    const g = await grupoPeso();
    expect(within(g).getAllByRole('radio')).toHaveLength(3);
    for (const nome of [/^em jejum$/i, /^depois do treino$/i, /^outro horário$/i]) {
      expect(within(g).getByRole('radio', { name: nome })).toBeTruthy();
    }
  });

  it('nenhuma condição vem marcada', async () => {
    montar();
    await pularAgua();
    const marcadas = within(await grupoPeso())
      .getAllByRole('radio')
      .filter((r) => (r as HTMLInputElement).checked);
    expect(marcadas).toHaveLength(0);
  });

  it('aceite H24: 78,4 kg "depois do treino" ⇒ onWeighIn(78400, "post_workout")', async () => {
    const { onWeighIn } = montar();
    await pularAgua();
    const g = await grupoPeso();
    preencher(within(g).getByLabelText(/^peso \(kg\)/i), '78,4');
    marcar(g, /^depois do treino$/i);
    fireEvent.click(within(g).getByRole('button', { name: /salvar pesagem/i }));
    expect(onWeighIn).toHaveBeenCalledTimes(1);
    expect(onWeighIn).toHaveBeenCalledWith(78_400, 'post_workout');
  });

  it.each([
    ['em jejum', 'fasting'],
    ['outro horário', 'other'],
  ] as const)('a condição "%s" vira "%s"', async (rotulo, condicao) => {
    const { onWeighIn } = montar();
    await pularAgua();
    const g = await grupoPeso();
    preencher(within(g).getByLabelText(/^peso \(kg\)/i), '70');
    marcar(g, new RegExp(`^${rotulo}$`, 'i'));
    fireEvent.click(within(g).getByRole('button', { name: /salvar pesagem/i }));
    expect(onWeighIn).toHaveBeenCalledWith(70_000, condicao);
  });

  it('sem escolher a condição ⇒ aviso e nada é gravado', async () => {
    const { onWeighIn } = montar();
    await pularAgua();
    const g = await grupoPeso();
    preencher(within(g).getByLabelText(/^peso \(kg\)/i), '78,4');
    fireEvent.click(within(g).getByRole('button', { name: /salvar pesagem/i }));
    expect(await within(await regiao()).findByRole('alert')).toBeTruthy();
    expect(onWeighIn).not.toHaveBeenCalled();
  });

  it.each(['', '0', '-70', 'abc', '10', '500'])('peso "%s" ⇒ aviso e nada é gravado', async (valor) => {
    const { onWeighIn } = montar();
    await pularAgua();
    const g = await grupoPeso();
    preencher(within(g).getByLabelText(/^peso \(kg\)/i), valor);
    marcar(g, /^em jejum$/i);
    fireEvent.click(within(g).getByRole('button', { name: /salvar pesagem/i }));
    expect(await within(await regiao()).findByRole('alert')).toBeTruthy();
    expect(onWeighIn).not.toHaveBeenCalled();
  });

  it('"Pular" na pesagem não grava nada', async () => {
    const { onWeighIn } = montar();
    await pularAgua();
    fireEvent.click(within(await grupoPeso()).getByRole('button', { name: /^pular/i }));
    expect(onWeighIn).not.toHaveBeenCalled();
  });
});

describe('PostWorkout: onDone', () => {
  it('não termina antes de responder a água', async () => {
    const { onDone } = montar(false);
    await grupoAgua();
    expect(onDone).not.toHaveBeenCalled();
  });

  it('sem pesagem: responder a água termina', async () => {
    const { onDone } = montar(false);
    fireEvent.click(within(await grupoAgua()).getByRole('button', { name: /^250 ml$/i }));
    await waitFor(() => expect(onDone).toHaveBeenCalledTimes(1));
  });

  it('com pesagem: responder só a água ainda não termina', async () => {
    const { onDone } = montar(true);
    fireEvent.click(within(await grupoAgua()).getByRole('button', { name: /^250 ml$/i }));
    await grupoPeso();
    expect(onDone).not.toHaveBeenCalled();
  });

  it('com pesagem: pular as duas termina', async () => {
    const { onDone } = montar(true);
    await pularAgua();
    fireEvent.click(within(await grupoPeso()).getByRole('button', { name: /^pular/i }));
    await waitFor(() => expect(onDone).toHaveBeenCalledTimes(1));
  });

  it('com pesagem: salvar a pesagem depois da água termina', async () => {
    const { onDone } = montar(true);
    fireEvent.click(within(await grupoAgua()).getByRole('button', { name: /^500 ml$/i }));
    const g = await grupoPeso();
    preencher(within(g).getByLabelText(/^peso \(kg\)/i), '78,4');
    marcar(g, /^depois do treino$/i);
    fireEvent.click(within(g).getByRole('button', { name: /salvar pesagem/i }));
    await waitFor(() => expect(onDone).toHaveBeenCalledTimes(1));
  });
});
