import type { CycleEntryRecord, ProfileRecord, RotinaDB } from '../db';
import type { FieldCipher } from '../field-cipher';
import { openJson, sealJson } from '../sealed';
import type { IsoUtc } from '../../domain/types';
import { CYCLE_CONSENT_VERSION, sortCycleEntries, validateCycleEntry, type CycleEntry } from '../../domain/cycle';
import type { ConsentRepository } from './consent-repo';

const PROFILE_ID: ProfileRecord['id'] = 'singleton';

/** O que vai cifrado no `payloadEnc` (tudo menos `id` e `createdAtUtc`). */
type CyclePayload = Omit<CycleEntry, 'id' | 'createdAtUtc'>;

/** Copia só os campos informados (nada de campo extra nem `undefined` dentro do blob). */
export function toPayload(entry: CyclePayload): CyclePayload {
  const payload: CyclePayload = {
    entryType: entry.entryType,
    occurredOn: entry.occurredOn,
    symptoms: [...entry.symptoms],
  };
  if (entry.energyLevel !== undefined) payload.energyLevel = entry.energyLevel;
  if (entry.notes !== undefined) payload.notes = entry.notes;
  return payload;
}

/**
 * Ciclo (H12). Tudo cifrado (sealJson/openJson). Ligar grava o consentimento e
 * `profile.cycleEnabled = true` na mesma transação; desligar só esconde (não apaga).
 * Apagar os dados do Ciclo é `DeleteService.deleteModule('cycle')` (T-109).
 */
export class CycleRepository {
  constructor(
    private readonly db: RotinaDB,
    private readonly cipher: FieldCipher,
    private readonly consent: ConsentRepository,
  ) {}

  async enable(nowUtc: IsoUtc): Promise<void> {
    await this.db.transaction('rw', this.db.profile, this.db.consentRecords, async () => {
      await this.consent.grant('cycle', CYCLE_CONSENT_VERSION, nowUtc);
      const updated = await this.db.profile.update(PROFILE_ID, { cycleEnabled: true });
      if (updated === 0) throw new Error('Perfil inexistente: confirme a maioridade antes de ligar o Ciclo.');
    });
  }

  /** Só esconde a área: registros e consentimento continuam gravados. */
  async disable(): Promise<void> {
    await this.db.profile.update(PROFILE_ID, { cycleEnabled: false });
  }

  /** Ligado = flag no perfil **e** consentimento vigente na versão atual do texto. */
  async isEnabled(): Promise<boolean> {
    const profile = await this.db.profile.get(PROFILE_ID);
    if (profile?.cycleEnabled !== true) return false;
    return this.consent.isActive('cycle', CYCLE_CONSENT_VERSION);
  }

  /** Mais recentes primeiro. */
  async list(): Promise<CycleEntry[]> {
    const records = await this.db.cycleEntries.toArray();
    const entries = await Promise.all(
      records.map(async (r): Promise<CycleEntry> => ({
        id: r.id,
        ...toPayload(await openJson<CyclePayload>(this.cipher, r.payloadEnc)),
        createdAtUtc: r.createdAtUtc,
      })),
    );
    return sortCycleEntries(entries);
  }

  /** Cria (sem `id`) ou edita (com `id`, mantendo a data de criação). */
  async save(entry: CyclePayload & { id?: string }, nowUtc: IsoUtc): Promise<CycleEntry> {
    if (!(await this.isEnabled())) throw new Error('O módulo Ciclo está desligado: ligue-o antes de registrar.');

    const payload = toPayload(entry);
    const id = entry.id ?? crypto.randomUUID();
    const validation = validateCycleEntry({ ...payload, id, createdAtUtc: nowUtc });
    if (!validation.ok) throw new Error(`Registro do ciclo inválido: ${validation.errors.join(' ')}`);

    // A cifra (WebCrypto) roda antes da transação: await externo dentro dela a encerraria.
    const payloadEnc = await sealJson(this.cipher, payload);

    const createdAtUtc = await this.db.transaction('rw', this.db.cycleEntries, async () => {
      const existing = entry.id === undefined ? undefined : await this.db.cycleEntries.get(id);
      if (entry.id !== undefined && !existing) throw new Error('Registro do ciclo inexistente.');
      const record: CycleEntryRecord = { id, createdAtUtc: existing?.createdAtUtc ?? nowUtc, payloadEnc };
      await this.db.cycleEntries.put(record);
      return record.createdAtUtc;
    });

    return { id, ...payload, createdAtUtc };
  }

  /**
   * Regrava um registro removido (o "Desfazer") com o mesmo `id` e o mesmo `createdAtUtc`.
   * Só grava se o id não existir: restaurar nunca sobrescreve um registro vivo.
   * `nowUtc` fica na assinatura para manter o padrão dos repositórios; a data de criação é a original.
   */
  async restore(entry: CycleEntry, _nowUtc: IsoUtc): Promise<CycleEntry> {
    if (!(await this.isEnabled())) throw new Error('O módulo Ciclo está desligado: ligue-o antes de restaurar.');

    const payload = toPayload(entry);
    const restored: CycleEntry = { id: entry.id, ...payload, createdAtUtc: entry.createdAtUtc };
    const validation = validateCycleEntry(restored);
    if (!validation.ok) throw new Error(`Registro do ciclo inválido: ${validation.errors.join(' ')}`);
    if (typeof entry.id !== 'string' || entry.id === '' || typeof entry.createdAtUtc !== 'string') {
      throw new Error('Registro do ciclo inválido: falta o id ou a data de criação.');
    }

    // A cifra (WebCrypto) roda antes da transação: await externo dentro dela a encerraria.
    const payloadEnc = await sealJson(this.cipher, payload);

    await this.db.transaction('rw', this.db.cycleEntries, async () => {
      if (await this.db.cycleEntries.get(entry.id)) throw new Error('Registro do ciclo já existe: nada foi restaurado.');
      await this.db.cycleEntries.add({ id: entry.id, createdAtUtc: entry.createdAtUtc, payloadEnc });
    });

    return restored;
  }

  async remove(entryId: string): Promise<void> {
    await this.db.cycleEntries.delete(entryId);
  }
}
