import Dexie, { type EntityTable } from 'dexie';
import { assertTimeZone } from '../domain/time';
import type { IsoUtc, TimeZoneId } from '../domain/types';

/**
 * Fila de eventos da notificação (H21/H22, D3-12 do plano do corte 3).
 *
 * O service worker NÃO abre o banco principal: ele grava aqui, num IndexedDB
 * separado e mínimo, só `{ tipo, quantidade, instante, fuso }` — nada sensível e
 * nada cifrado (o SW não usa a chave local). A página consolida a fila no banco
 * principal ao abrir, ao voltar ao primeiro plano e quando o SW avisa por
 * `postMessage`. A consolidação é idempotente: cada evento vira um registro com
 * `occurrenceKey = notif:<id>` (índice único), e só depois sai da fila.
 */
export const EVENT_QUEUE_DB_NAME = 'rotina-saudavel-eventos';

/** Campos comuns. `attempts` conta as consolidações que falharam (ausente = nenhuma). */
interface QueuedEventBase {
  id: string;
  occurredAtUtc: IsoUtc;
  timeZoneId: TimeZoneId;
  attempts?: number;
}

export type QueuedEvent =
  | (QueuedEventBase & { type: 'water'; amountMl: number })
  | (QueuedEventBase & { type: 'meal_eaten'; scheduleId: string })
  | (QueuedEventBase & { type: 'meal_later'; scheduleId: string });

/** Um evento que falha esse número de vezes é descartado da fila (não trava as consolidações seguintes). */
export const MAX_EVENT_ATTEMPTS = 5;

export class EventQueueDB extends Dexie {
  events!: EntityTable<QueuedEvent, 'id'>;

  constructor(name = EVENT_QUEUE_DB_NAME) {
    super(name);
    this.version(1).stores({ events: 'id, occurredAtUtc' });
  }
}

/** Chave idempotente do registro gerado por um evento da fila. */
export function eventOccurrenceKey(eventId: string): string {
  return `notif:${eventId}`;
}

function validateEvent(event: QueuedEvent): string[] {
  const errors: string[] = [];
  if (event.id.trim() === '') errors.push('O evento precisa de um id.');
  if (event.type === 'water') {
    if (!Number.isInteger(event.amountMl) || event.amountMl <= 0) {
      errors.push('A quantidade de água deve ser um número inteiro de ml maior que zero.');
    }
  } else if (event.scheduleId.trim() === '') {
    errors.push('O evento de refeição precisa do id do horário.');
  }
  if (Number.isNaN(Date.parse(event.occurredAtUtc))) errors.push('Instante do evento inválido.');
  try {
    assertTimeZone(event.timeZoneId);
  } catch {
    errors.push('Fuso do evento inválido.');
  }
  return errors;
}

/** Usado pelo SW e pelos testes. O mesmo id de novo substitui (o SW pode repetir). */
export async function enqueueEvent(queue: EventQueueDB, event: QueuedEvent): Promise<void> {
  const errors = validateEvent(event);
  if (errors.length > 0) throw new Error(errors.join(' '));
  await queue.events.put(event);
}
