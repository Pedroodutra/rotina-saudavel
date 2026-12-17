import type { EffectiveMeal, MealSchedule } from '../../domain/meal-schedule';
import type { MealRecord } from '../../domain/nutrition';
import type { IsoUtc, LocalDate, RecurrencePlan } from '../../domain/types';
import type { RotinaDB } from '../db';

export type NewMealSchedule = Omit<MealSchedule, 'id' | 'recurrencePlanId' | 'createdAtUtc' | 'updatedAtUtc'> & {
  rule: RecurrencePlan['rule'];
};

/**
 * Refeições com horário (H22/H23). Horário em `recurrencePlans`
 * (`moduleType: 'meal'`), o resto em `mealSchedules`, e o que aconteceu em cada
 * dia em `mealDayStatus` (um registro por horário e dia).
 */
export class MealScheduleRepository {
  constructor(private readonly db: RotinaDB) {}

  async list(): Promise<Array<{ schedule: MealSchedule; plan: RecurrencePlan }>> {
    // SCAFFOLD: substituir em T-318
    void this.db;
    throw new Error('não implementado');
  }

  /** Cria plano de recorrência + horário numa transação. */
  async save(_input: NewMealSchedule & { id?: string }, _nowUtc: IsoUtc): Promise<MealSchedule> {
    // SCAFFOLD: substituir em T-318
    throw new Error('não implementado');
  }

  async archive(_id: string, _nowUtc: IsoUtc): Promise<void> {
    // SCAFFOLD: substituir em T-318
    throw new Error('não implementado');
  }

  /** Refeições do dia com adiamentos e junções aplicados. */
  async day(_date: LocalDate): Promise<EffectiveMeal[]> {
    // SCAFFOLD: substituir em T-318
    throw new Error('não implementado');
  }

  /** "Já comi": grava a refeição com os itens planejados (e os juntados) e marca 'eaten'. Idempotente. */
  async markEaten(_scheduleId: string, _date: LocalDate, _nowUtc: IsoUtc): Promise<MealRecord> {
    // SCAFFOLD: substituir em T-318
    throw new Error('não implementado');
  }

  /** "Mais tarde" (+30 min) ou "Deixar para depois" (+30/+60 min ou fim do treino). */
  async postpone(
    _scheduleId: string,
    _date: LocalDate,
    _to: { minutes: number } | { afterWorkoutSessionId: string },
    _nowUtc: IsoUtc,
  ): Promise<void> {
    // SCAFFOLD: substituir em T-318
    throw new Error('não implementado');
  }

  /** "Juntar com a próxima": a refeição some do dia e os itens vão para a próxima pendente. */
  async mergeIntoNext(_scheduleId: string, _date: LocalDate, _nowUtc: IsoUtc): Promise<void> {
    // SCAFFOLD: substituir em T-318
    throw new Error('não implementado');
  }
}
