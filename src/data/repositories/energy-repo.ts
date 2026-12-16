import type { RotinaDB } from '../db';
import type { FieldCipher } from '../field-cipher';
import type { IsoUtc, LocalDate, TimeZoneId } from '../../domain/types';
import type { DailyBalance, DailyEnergyEstimate, EnergyProfile, WeightLog } from '../../domain/energy';
import type { ConsentRepository } from './consent-repo';

/** Um dia do histórico de 7/30 dias (H15). */
export interface EnergyDay {
  localDate: LocalDate;
  /** kcal informadas; ausente = nenhuma refeição registrada no dia. */
  intakeKcal?: number;
  estimate: DailyEnergyEstimate;
  balance: DailyBalance;
  /** Peso registrado NAQUELE dia (para o gráfico), se houver. */
  weightKg?: number;
}

/**
 * Medidas pessoais e estimativa energética (H15). Peso e medidas cifrados.
 * Lê refeições e treinos concluídos para montar o dia; não grava estimativas
 * (são recalculadas, sempre com `modelVersion`).
 */
export class EnergyRepository {
  constructor(
    private readonly db: RotinaDB,
    private readonly cipher: FieldCipher,
    private readonly consent: ConsentRepository,
  ) {}

  async enable(_nowUtc: IsoUtc): Promise<void> {
    void this.db;
    void this.cipher;
    void this.consent;
    throw new Error('não implementado'); // SCAFFOLD: substituir em T-108
  }

  async disable(): Promise<void> {
    throw new Error('não implementado'); // SCAFFOLD: substituir em T-108
  }

  async isEnabled(): Promise<boolean> {
    throw new Error('não implementado'); // SCAFFOLD: substituir em T-108
  }

  async addWeight(_weightGrams: number, _recordedAtUtc: IsoUtc, _timeZoneId: TimeZoneId): Promise<WeightLog> {
    throw new Error('não implementado'); // SCAFFOLD: substituir em T-108
  }

  async removeWeight(_id: string): Promise<void> {
    throw new Error('não implementado'); // SCAFFOLD: substituir em T-108
  }

  async listWeights(): Promise<WeightLog[]> {
    throw new Error('não implementado'); // SCAFFOLD: substituir em T-108
  }

  /** Grava uma nova linha do histórico de perfil valendo a partir de `effectiveFrom`. */
  async saveProfile(_profile: Omit<EnergyProfile, 'id' | 'createdAtUtc'>, _nowUtc: IsoUtc): Promise<EnergyProfile> {
    throw new Error('não implementado'); // SCAFFOLD: substituir em T-108
  }

  async currentProfile(_today: LocalDate): Promise<EnergyProfile | undefined> {
    throw new Error('não implementado'); // SCAFFOLD: substituir em T-108
  }

  async day(_date: LocalDate): Promise<EnergyDay> {
    throw new Error('não implementado'); // SCAFFOLD: substituir em T-108
  }

  /** Os `days` dias terminando em `today` (7 ou 30), do mais antigo ao mais novo. */
  async history(_today: LocalDate, _days: 7 | 30): Promise<EnergyDay[]> {
    throw new Error('não implementado'); // SCAFFOLD: substituir em T-108
  }
}
