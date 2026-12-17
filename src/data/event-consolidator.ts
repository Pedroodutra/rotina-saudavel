import type { RotinaDB } from './db';
import type { EventQueueDB } from './event-queue';

/**
 * Leva a fila do SW para o banco principal (página, nunca o SW):
 * água ⇒ `waterLogs` (`source: 'notification'`, `occurrenceKey: notif:<id>`);
 * "Já comi" / "Mais tarde" ⇒ `MealScheduleRepository`. Evento já consolidado
 * (ConstraintError no índice único) só sai da fila. Devolve quantos entraram.
 */
export class EventConsolidator {
  constructor(
    private readonly db: RotinaDB,
    private readonly queue: EventQueueDB,
  ) {}

  async consolidate(_nowUtc: string): Promise<number> {
    // SCAFFOLD: substituir em T-323
    void this.db;
    void this.queue;
    throw new Error('não implementado');
  }
}
