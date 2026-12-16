import type { DataNeed } from '../domain/energy-calibration';
import type { LocalDate } from '../domain/types';

/**
 * Textos neutros (sem cobrança) dos pedidos de dados da calibração (D-E4).
 * Cópia de `needText` de `screens/energy.tsx`, usada pelo Hoje.
 * TODO: unificar — energy.tsx deve passar a importar daqui.
 */

function shortDate(date: LocalDate): string {
  const [, m, d] = date.split('-');
  return `${d}/${m}`;
}

function datesList(dates: readonly LocalDate[]): string {
  const parts = dates.map(shortDate);
  if (parts.length <= 1) return parts.join('');
  return `${parts.slice(0, -1).join(', ')} e ${parts[parts.length - 1]}`;
}

/** Texto neutro, sem cobrança, para cada dado útil à calibração. */
export function dataNeedText(need: DataNeed): string {
  switch (need.kind) {
    case 'complete_profile':
      return 'Complete as medidas pessoais para a fórmula servir de ponto de partida.';
    case 'weigh_in':
      return `Registre o peso ${need.missingThisWeek} ${need.missingThisWeek === 1 ? 'vez' : 'vezes'} esta semana.`;
    case 'mark_days_complete':
      return `Marque se as refeições de ${datesList(need.pendingDates)} estão completas (botão "dia completo" em Alimentação).`;
    case 'more_valid_days':
      return need.remaining === 1
        ? 'Falta 1 dia válido (com o dia completo marcado) para a primeira calibração.'
        : `Faltam ${need.remaining} dias válidos (com o dia completo marcado) para a primeira calibração.`;
    case 'more_weigh_ins':
      return need.remaining === 1
        ? 'Falta 1 pesagem nos últimos 28 dias.'
        : `Faltam ${need.remaining} pesagens nos últimos 28 dias.`;
    case 'spread_weigh_ins':
      return `Distribua as pesagens por mais ${need.daysRemaining} ${need.daysRemaining === 1 ? 'dia' : 'dias'}, para a primeira e a última ficarem mais afastadas.`;
  }
}
