import { describe, expect, it } from 'vitest';
import { streakOf } from './streak';
import type { LocalDate } from './types';

/**
 * T-319 (H23): dias seguidos, opcional. Sequência atual e a melhor, nada mais:
 * um dia vazio só encerra a sequência atual (sem texto, sem "perdeu"), e hoje
 * ainda sem registro não zera (conta até ontem).
 * Contrato inferido: datas repetidas ou fora de ordem são aceitas; datas depois
 * de hoje são ignoradas.
 */

const HOJE: LocalDate = '2026-12-17';

describe('streakOf', () => {
  it('sem nenhum registro ⇒ 0 e 0', () => {
    expect(streakOf([], HOJE)).toEqual({ current: 0, best: 0 });
  });

  it('hoje, ontem e anteontem ⇒ 3 seguidos', () => {
    expect(streakOf(['2026-12-15', '2026-12-16', '2026-12-17'], HOJE)).toEqual({ current: 3, best: 3 });
  });

  it('hoje ainda sem registro não zera: conta até ontem', () => {
    expect(streakOf(['2026-12-14', '2026-12-15', '2026-12-16'], HOJE).current).toBe(3);
  });

  it('só hoje ⇒ 1', () => {
    expect(streakOf([HOJE], HOJE)).toEqual({ current: 1, best: 1 });
  });

  it('último registro anteontem ⇒ sequência atual 0, a melhor fica', () => {
    expect(streakOf(['2026-12-13', '2026-12-14', '2026-12-15'], HOJE)).toEqual({ current: 0, best: 3 });
  });

  it('um dia vazio encerra a sequência, e a melhor continua guardada', () => {
    const datas: LocalDate[] = ['2026-12-10', '2026-12-11', '2026-12-12', '2026-12-13', '2026-12-15', '2026-12-16', '2026-12-17'];
    expect(streakOf(datas, HOJE)).toEqual({ current: 3, best: 4 });
  });

  it('a sequência atual pode ser a melhor', () => {
    const datas: LocalDate[] = ['2026-12-01', '2026-12-02', '2026-12-14', '2026-12-15', '2026-12-16', '2026-12-17'];
    expect(streakOf(datas, HOJE)).toEqual({ current: 4, best: 4 });
  });

  it('datas repetidas contam uma vez', () => {
    expect(streakOf(['2026-12-16', '2026-12-16', '2026-12-17', '2026-12-17'], HOJE)).toEqual({ current: 2, best: 2 });
  });

  it('a ordem da lista não importa', () => {
    expect(streakOf(['2026-12-17', '2026-12-15', '2026-12-16'], HOJE)).toEqual({ current: 3, best: 3 });
  });

  it('atravessa a virada do mês e do ano', () => {
    expect(streakOf(['2026-12-30', '2026-12-31', '2027-01-01'], '2027-01-01')).toEqual({ current: 3, best: 3 });
  });

  it('datas depois de hoje são ignoradas', () => {
    expect(streakOf(['2026-12-17', '2026-12-18', '2026-12-19', '2026-12-20'], HOJE)).toEqual({ current: 1, best: 1 });
  });

  it('o resultado tem só os números (nenhum texto ou aviso de perda)', () => {
    expect(Object.keys(streakOf(['2026-12-10', '2026-12-12'], HOJE)).sort()).toEqual(['best', 'current']);
  });
});
