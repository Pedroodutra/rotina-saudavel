// @vitest-environment happy-dom
import 'fake-indexeddb/auto';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/preact';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createDataLayer, type DataLayer } from '../../data';
import { RotinaDB } from '../../data/db';
import { CONSENT_TEXTS } from '../../domain/consent';
import { SettingsScreen } from './settings';

/**
 * Revisão 2 da T-114 (Ajustes, H12/H15):
 * - WCAG 2.4.3: depois de aceitar o consentimento, o foco vai para "Desligar X" (não cai no
 *   body); depois de desligar, vai para "Ligar X"; cancelar devolve o foco a "Ligar X".
 * - O diálogo mostra o texto de consentimento do domínio (`CONSENT_TEXTS`), o mesmo da versão gravada.
 * - Se ligar/desligar der certo e só a releitura falhar: "X ligado, mas não foi possível atualizar a tela."
 * - A confirmação de exclusão de Ciclo/Balanço diz que apaga o consentimento e que o módulo fica desligado.
 */

const AGORA = '2026-12-16T12:00:00.000Z';

let db: RotinaDB;
let data: DataLayer;

beforeEach(async () => {
  db = new RotinaDB(`teste-ajustes-r2-${crypto.randomUUID()}`);
  data = createDataLayer(db);
  await data.cipher.init();
  await data.profile.confirmAdult('2026-12-01T12:00:00.000Z');
});

afterEach(async () => {
  cleanup();
  vi.restoreAllMocks();
  await db.delete();
});

function modulos(): Promise<HTMLElement> {
  return screen.findByRole('region', { name: /módulos opcionais/i });
}

const MODULOS = [
  { nome: 'Ciclo', escopo: 'cycle' as const, repo: () => data.cycle },
  { nome: 'Balanço', escopo: 'energy' as const, repo: () => data.energy },
];

describe('SettingsScreen — foco ao ligar e desligar módulo (WCAG 2.4.3)', () => {
  for (const { nome, repo } of MODULOS) {
    it(`aceitar o consentimento leva o foco para "Desligar ${nome}"`, async () => {
      render(<SettingsScreen data={data} platform="other" />);
      const regiao = await modulos();
      const ligar = within(regiao).getByRole('button', { name: new RegExp(`^ligar ${nome}$`, 'i') });
      ligar.focus();
      fireEvent.click(ligar);
      const dialogo = await screen.findByRole('dialog', { name: new RegExp(nome, 'i') });
      fireEvent.click(within(dialogo).getByRole('button', { name: /^aceitar e ligar$/i }));

      const desligar = await within(regiao).findByRole('button', { name: new RegExp(`^desligar ${nome}$`, 'i') });
      await waitFor(() => expect(document.activeElement).toBe(desligar));
      expect(screen.queryByRole('dialog')).toBeNull();
    });

    it(`desligar o ${nome} leva o foco para "Ligar ${nome}"`, async () => {
      await repo().enable(AGORA);
      render(<SettingsScreen data={data} platform="other" />);
      const regiao = await modulos();
      const desligar = await within(regiao).findByRole('button', { name: new RegExp(`^desligar ${nome}$`, 'i') });
      desligar.focus();
      fireEvent.click(desligar);

      const ligar = await within(regiao).findByRole('button', { name: new RegExp(`^ligar ${nome}$`, 'i') });
      await waitFor(() => expect(document.activeElement).toBe(ligar));
    });

    it(`cancelar o consentimento devolve o foco para "Ligar ${nome}"`, async () => {
      render(<SettingsScreen data={data} platform="other" />);
      const regiao = await modulos();
      const ligar = within(regiao).getByRole('button', { name: new RegExp(`^ligar ${nome}$`, 'i') });
      ligar.focus();
      fireEvent.click(ligar);
      const dialogo = await screen.findByRole('dialog', { name: new RegExp(nome, 'i') });
      fireEvent.click(within(dialogo).getByRole('button', { name: /^cancelar$/i }));

      await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
      await waitFor(() => expect(document.activeElement).toBe(within(regiao).getByRole('button', { name: new RegExp(`^ligar ${nome}$`, 'i') })));
    });
  }
});

describe('SettingsScreen — texto do consentimento vem do domínio', () => {
  for (const { nome, escopo } of MODULOS) {
    it(`o diálogo do ${nome} mostra o texto e a versão de CONSENT_TEXTS.${escopo}`, async () => {
      render(<SettingsScreen data={data} platform="other" />);
      const regiao = await modulos();
      fireEvent.click(within(regiao).getByRole('button', { name: new RegExp(`^ligar ${nome}$`, 'i') }));
      const dialogo = await screen.findByRole('dialog', { name: new RegExp(nome, 'i') });

      expect(dialogo.textContent).toContain(CONSENT_TEXTS[escopo].text);
      expect(dialogo.textContent).toContain(CONSENT_TEXTS[escopo].policyVersion);
    });
  }
});

describe('SettingsScreen — ligou/desligou, mas a releitura falhou', () => {
  for (const { nome, repo } of MODULOS) {
    it(`ligar o ${nome} deu certo e só a tela não atualizou: avisa isso, sem dizer que não ligou`, async () => {
      render(<SettingsScreen data={data} platform="other" />);
      const regiao = await modulos();
      vi.spyOn(data.medication, 'listActive').mockRejectedValue(new Error('falha na releitura'));
      fireEvent.click(within(regiao).getByRole('button', { name: new RegExp(`^ligar ${nome}$`, 'i') }));
      const dialogo = await screen.findByRole('dialog', { name: new RegExp(nome, 'i') });
      fireEvent.click(within(dialogo).getByRole('button', { name: /^aceitar e ligar$/i }));

      const alerta = await within(regiao).findByRole('alert');
      expect(alerta.textContent).toBe(`${nome} ligado, mas não foi possível atualizar a tela.`);
      expect(await repo().isEnabled()).toBe(true);
      expect(regiao.textContent).not.toMatch(/não foi possível ligar/i);
    });

    it(`desligar o ${nome} deu certo e só a tela não atualizou: avisa isso`, async () => {
      await repo().enable(AGORA);
      render(<SettingsScreen data={data} platform="other" />);
      const regiao = await modulos();
      const desligar = await within(regiao).findByRole('button', { name: new RegExp(`^desligar ${nome}$`, 'i') });
      vi.spyOn(data.medication, 'listActive').mockRejectedValue(new Error('falha na releitura'));
      fireEvent.click(desligar);

      const alerta = await within(regiao).findByRole('alert');
      expect(alerta.textContent).toBe(`${nome} desligado, mas não foi possível atualizar a tela.`);
      expect(await repo().isEnabled()).toBe(false);
      expect(regiao.textContent).not.toMatch(/não foi possível desligar/i);
    });
  }

  it('excluir os dados do Ciclo deu certo e só a tela não atualizou: avisa isso', async () => {
    await data.cycle.enable(AGORA);
    render(<SettingsScreen data={data} platform="other" />);
    fireEvent.click(await screen.findByRole('button', { name: /^excluir dados de ciclo$/i }));
    vi.spyOn(data.medication, 'listActive').mockRejectedValue(new Error('falha na releitura'));
    fireEvent.click(await screen.findByRole('button', { name: /sim, excluir/i }));

    const regiao = screen.getByRole('region', { name: /excluir dados/i });
    const alerta = await within(regiao).findByRole('alert');
    expect(alerta.textContent).toBe('Dados de Ciclo excluídos, mas não foi possível atualizar a tela.');
    expect(await data.cycle.isEnabled()).toBe(false);
  });
});

describe('SettingsScreen — confirmação de exclusão de módulo opcional', () => {
  for (const { nome } of MODULOS) {
    it(`excluir os dados de ${nome} avisa que apaga o consentimento e deixa o módulo desligado`, async () => {
      render(<SettingsScreen data={data} platform="other" />);
      fireEvent.click(await screen.findByRole('button', { name: new RegExp(`^excluir dados de ${nome}$`, 'i') }));

      const confirmacao = await screen.findByRole('alertdialog');
      expect(confirmacao.textContent).toMatch(/consentimento/i);
      expect(confirmacao.textContent).toMatch(/desligado/i);
    });
  }

  it('os módulos sem consentimento não falam de consentimento', async () => {
    render(<SettingsScreen data={data} platform="other" />);
    fireEvent.click(await screen.findByRole('button', { name: /^excluir dados de água$/i }));

    const confirmacao = await screen.findByRole('alertdialog');
    expect(confirmacao.textContent).not.toMatch(/consentimento/i);
    expect(confirmacao.textContent).toMatch(/apaga planos e registros deste módulo/i);
  });
});
