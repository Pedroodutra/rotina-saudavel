import Dexie, { type EntityTable } from 'dexie';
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

export type QueuedEvent =
  | { id: string; type: 'water'; amountMl: number; occurredAtUtc: IsoUtc; timeZoneId: TimeZoneId }
  | { id: string; type: 'meal_eaten'; scheduleId: string; occurredAtUtc: IsoUtc; timeZoneId: TimeZoneId }
  | { id: string; type: 'meal_later'; scheduleId: string; occurredAtUtc: IsoUtc; timeZoneId: TimeZoneId };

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

/** Usado pelo SW e pelos testes. */
export async function enqueueEvent(_queue: EventQueueDB, _event: QueuedEvent): Promise<void> {
  // SCAFFOLD: substituir em T-323
  throw new Error('não implementado');
}
