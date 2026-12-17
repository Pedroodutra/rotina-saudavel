import { describe, expect, it } from 'vitest';
import { DEFAULT_WEIGH_IN_PROMPT, shouldAskWeighIn, type WeighInPrompt } from './post-workout';
import type { LocalDate } from './types';

/**
 * T-315 (H24): "Você se pesou hoje?" no fim do treino.
 * - Só com o Balanço ligado (o peso é dado do Balanço e exige consentimento).
 * - `every_workout`: pergunta em todo treino. `off`: nunca.
 * - `weekly`: só quando a última pesagem tem 7 dias ou mais (ou não há nenhuma).
 */

const HOJE: LocalDate = '2026-12-17';

function pergunta(prompt: WeighInPrompt, lastWeighInDate: LocalDate | undefined, energyEnabled = true, today = HOJE): boolean {
  return shouldAskWeighIn({ prompt, energyEnabled, lastWeighInDate, today });
}

describe('shouldAskWeighIn', () => {
  it('o padrão é perguntar em todo treino', () => {
    expect(DEFAULT_WEIGH_IN_PROMPT).toBe('every_workout');
  });

  it('"sempre" com o Balanço ligado ⇒ pergunta', () => {
    expect(pergunta('every_workout', '2026-12-16')).toBe(true);
  });

  it('"sempre" sem nenhuma pesagem anterior ⇒ pergunta', () => {
    expect(pergunta('every_workout', undefined)).toBe(true);
  });

  it('"nunca" ⇒ não pergunta, mesmo sem pesagem há semanas', () => {
    expect(pergunta('off', '2026-11-01')).toBe(false);
  });

  it('Balanço desligado ⇒ não pergunta com "sempre"', () => {
    expect(pergunta('every_workout', undefined, false)).toBe(false);
  });

  it('Balanço desligado ⇒ não pergunta com "uma vez por semana", mesmo vencida', () => {
    expect(pergunta('weekly', '2026-11-01', false)).toBe(false);
  });

  it('semanal sem nenhuma pesagem ⇒ pergunta', () => {
    expect(pergunta('weekly', undefined)).toBe(true);
  });

  it('semanal com a última pesagem há exatamente 7 dias ⇒ pergunta', () => {
    expect(pergunta('weekly', '2026-12-10')).toBe(true);
  });

  it('semanal com a última pesagem há 6 dias ⇒ não pergunta', () => {
    expect(pergunta('weekly', '2026-12-11')).toBe(false);
  });

  it('semanal com pesagem hoje ⇒ não pergunta', () => {
    expect(pergunta('weekly', HOJE)).toBe(false);
  });

  it('semanal conta dias de calendário através da virada do ano (26/12 → 02/01 = 7 dias)', () => {
    expect(pergunta('weekly', '2026-12-26', true, '2027-01-02')).toBe(true);
  });

  it('semanal através da virada do mês (27/11 → 03/12 = 6 dias) ⇒ não pergunta', () => {
    expect(pergunta('weekly', '2026-11-27', true, '2026-12-03')).toBe(false);
  });
});
