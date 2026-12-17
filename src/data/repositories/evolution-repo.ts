import type { ConsistencyWeek, StrengthMark, WeightPoint } from '../../domain/evolution';
import type { WeightCondition } from '../../domain/energy';
import type { LocalDate } from '../../domain/types';
import type { RotinaDB } from '../db';
import type { EnergyRepository } from './energy-repo';

/** Evolução (H25): só leitura. O Peso só existe com o Balanço ligado (peso é dado do Balanço). */
export class EvolutionRepository {
  constructor(
    private readonly db: RotinaDB,
    private readonly energy: EnergyRepository,
  ) {}

  /** Exercícios com pelo menos uma série de carga × reps, por nome. */
  async strengthExercises(): Promise<Array<{ exerciseId: string; name: string }>> {
    // SCAFFOLD: substituir em T-326
    void this.db;
    void this.energy;
    throw new Error('não implementado');
  }

  async strength(_exerciseId: string): Promise<StrengthMark[]> {
    // SCAFFOLD: substituir em T-326
    throw new Error('não implementado');
  }

  /** `undefined` quando o Balanço está desligado. */
  async weight(): Promise<Partial<Record<WeightCondition | 'unknown', WeightPoint[]>> | undefined> {
    // SCAFFOLD: substituir em T-326
    throw new Error('não implementado');
  }

  async consistency(_from: LocalDate, _to: LocalDate): Promise<ConsistencyWeek[]> {
    // SCAFFOLD: substituir em T-326
    throw new Error('não implementado');
  }
}
