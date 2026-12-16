import 'fake-indexeddb/auto';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { RotinaDB } from '../db';
import { FieldCipher } from '../field-cipher';
import { openJson } from '../sealed';
import { CYCLE_CONSENT_VERSION, type CycleEntry } from '../../domain/cycle';
import { ConsentRepository } from './consent-repo';
import { CycleRepository } from './cycle-repo';
import { ProfileRepository } from './profile-repo';

const AGORA = '2026-12-16T11:05:00.000Z';
const DEPOIS = '2026-12-16T15:30:00.000Z';
const DATA_SANGRAMENTO = '2026-12-09';
const DATA_REGISTRO = '2026-12-10';
const NOTA = 'Observação muito pessoal';

type NovoRegistro = Omit<CycleEntry, 'id' | 'createdAtUtc'> & { id?: string };

const DIARIO: NovoRegistro = {
  entryType: 'daily_log',
  occurredOn: DATA_REGISTRO,
  symptoms: ['cramps', 'headache'],
  energyLevel: 2,
  notes: NOTA,
};

let db: RotinaDB;
let cipher: FieldCipher;
let consent: ConsentRepository;
let repo: CycleRepository;

beforeEach(async () => {
  db = new RotinaDB(`teste-ciclo-${crypto.randomUUID()}`);
  cipher = new FieldCipher(db);
  await cipher.init();
  consent = new ConsentRepository(db);
  repo = new CycleRepository(db, cipher, consent);
  await new ProfileRepository(db).confirmAdult('2026-12-01T10:00:00.000Z');
});

afterEach(async () => {
  await db.delete();
});

async function ligar(): Promise<void> {
  await repo.enable(AGORA);
}

describe('CycleRepository: ligar e desligar', () => {
  it('o módulo vem desligado por padrão', async () => {
    expect(await repo.isEnabled()).toBe(false);
  });

  it('o módulo vem desligado mesmo sem perfil gravado', async () => {
    await db.profile.clear();

    expect(await repo.isEnabled()).toBe(false);
  });

  it('ligar grava o consentimento do ciclo com data e versão do texto', async () => {
    await ligar();

    const registros = await db.consentRecords.toArray();
    expect(registros).toHaveLength(1);
    expect(registros[0]).toMatchObject({ scope: 'cycle', policyVersion: CYCLE_CONSENT_VERSION, grantedAtUtc: AGORA });
  });

  it('ligar marca o flag do ciclo no perfil', async () => {
    await ligar();

    expect((await db.profile.get('singleton'))?.cycleEnabled).toBe(true);
    expect(await repo.isEnabled()).toBe(true);
  });

  it('consentimento e flag na mesma transação: falha no perfil não deixa consentimento solto', async () => {
    const falhar = (): never => {
      throw new Error('falha injetada');
    };
    db.profile.hook('updating', falhar);
    db.profile.hook('creating', falhar);

    await expect(ligar()).rejects.toThrow('falha injetada');

    expect(await db.consentRecords.count()).toBe(0);
  });

  it('flag ligado sem consentimento não conta como ligado', async () => {
    await db.profile.update('singleton', { cycleEnabled: true });

    expect(await repo.isEnabled()).toBe(false);
  });

  it('consentimento revogado faz o módulo contar como desligado', async () => {
    await ligar();

    await consent.revoke('cycle', DEPOIS);

    expect(await repo.isEnabled()).toBe(false);
  });

  it('consentimento de versão antiga do texto faz o módulo contar como desligado', async () => {
    await db.profile.update('singleton', { cycleEnabled: true });
    await consent.grant('cycle', 'ciclo-consentimento@0', AGORA);

    expect(await repo.isEnabled()).toBe(false);
  });

  it('desligar baixa o flag do perfil', async () => {
    await ligar();

    await repo.disable();

    expect((await db.profile.get('singleton'))?.cycleEnabled).not.toBe(true);
    expect(await repo.isEnabled()).toBe(false);
  });

  it('desligar não apaga os registros do ciclo', async () => {
    await ligar();
    await repo.save(DIARIO, AGORA);

    await repo.disable();

    expect(await db.cycleEntries.count()).toBe(1);
  });

  it('desligar não apaga o registro de consentimento', async () => {
    await ligar();

    await repo.disable();

    expect(await db.consentRecords.count()).toBe(1);
  });

  it('religar depois de desligar mostra os registros antigos', async () => {
    await ligar();
    const salvo = await repo.save(DIARIO, AGORA);
    await repo.disable();

    await repo.enable(DEPOIS);

    expect((await repo.list()).map((e) => e.id)).toEqual([salvo.id]);
  });
});

describe('CycleRepository: registros', () => {
  it('save devolve o registro com id e data de criação', async () => {
    await ligar();

    const salvo = await repo.save(DIARIO, AGORA);

    expect(salvo).toMatchObject({ ...DIARIO, createdAtUtc: AGORA });
    expect(salvo.id).toEqual(expect.any(String));
  });

  it('list devolve o registro decifrado', async () => {
    await ligar();
    const salvo = await repo.save(DIARIO, AGORA);

    expect(await repo.list()).toEqual([salvo]);
  });

  it('registra o início do sangramento sem sintomas', async () => {
    await ligar();

    const salvo = await repo.save({ entryType: 'bleeding_start', occurredOn: DATA_SANGRAMENTO, symptoms: [] }, AGORA);

    expect(await repo.list()).toEqual([salvo]);
  });

  it('list traz os mais recentes primeiro', async () => {
    await ligar();
    const sangramento = await repo.save({ entryType: 'bleeding_start', occurredOn: DATA_SANGRAMENTO, symptoms: [] }, AGORA);
    const diario = await repo.save(DIARIO, AGORA);
    const antigo = await repo.save({ ...DIARIO, occurredOn: '2026-11-15' }, DEPOIS);

    expect((await repo.list()).map((e) => e.id)).toEqual([diario.id, sangramento.id, antigo.id]);
  });

  it('salvar com o módulo desligado é recusado e nada é gravado', async () => {
    await expect(repo.save(DIARIO, AGORA)).rejects.not.toThrow('não implementado');

    expect(await db.cycleEntries.count()).toBe(0);
  });

  it('sintoma fora da lista é recusado e nada é gravado', async () => {
    await ligar();
    const invalido = { ...DIARIO, symptoms: ['sintoma_inventado'] } as unknown as NovoRegistro;

    await expect(repo.save(invalido, AGORA)).rejects.not.toThrow('não implementado');

    expect(await db.cycleEntries.count()).toBe(0);
  });

  it('energia fora de 1 a 5 é recusada e nada é gravado', async () => {
    await ligar();
    const invalido = { ...DIARIO, energyLevel: 6 } as unknown as NovoRegistro;

    await expect(repo.save(invalido, AGORA)).rejects.not.toThrow('não implementado');

    expect(await db.cycleEntries.count()).toBe(0);
  });

  it('save com id existente edita o registro sem duplicar e mantém a data de criação', async () => {
    await ligar();
    const salvo = await repo.save(DIARIO, AGORA);

    const editado = await repo.save({ ...DIARIO, id: salvo.id, energyLevel: 5, notes: 'Melhorou' }, DEPOIS);

    expect(editado).toMatchObject({ id: salvo.id, energyLevel: 5, notes: 'Melhorou', createdAtUtc: AGORA });
    expect(await repo.list()).toEqual([editado]);
  });

  it('remove apaga só o registro indicado', async () => {
    await ligar();
    const fica = await repo.save(DIARIO, AGORA);
    const sai = await repo.save({ entryType: 'bleeding_start', occurredOn: DATA_SANGRAMENTO, symptoms: [] }, AGORA);

    await repo.remove(sai.id);

    expect((await repo.list()).map((e) => e.id)).toEqual([fica.id]);
  });
});

describe('CycleRepository: cifra', () => {
  it('em claro ficam só id, criação e o blob cifrado', async () => {
    await ligar();
    const salvo = await repo.save(DIARIO, AGORA);

    const cru = await db.cycleEntries.get(salvo.id);

    expect(Object.keys(cru ?? {}).sort()).toEqual(['createdAtUtc', 'id', 'payloadEnc']);
  });

  it('a leitura crua da tabela não contém data, tipo, sintomas, energia nem observação', async () => {
    await ligar();
    await repo.save(DIARIO, AGORA);
    await repo.save({ entryType: 'bleeding_start', occurredOn: DATA_SANGRAMENTO, symptoms: ['back_pain'] }, AGORA);

    const cru = JSON.stringify(await db.cycleEntries.toArray());

    for (const segredo of [DATA_REGISTRO, DATA_SANGRAMENTO, 'daily_log', 'bleeding_start', 'cramps', 'headache', 'back_pain', 'energyLevel', 'symptoms', NOTA]) {
      expect(cru).not.toContain(segredo);
    }
  });

  it('o blob cifrado abre com a chave local e traz o conteúdo do registro', async () => {
    await ligar();
    const salvo = await repo.save(DIARIO, AGORA);

    const cru = await db.cycleEntries.get(salvo.id);
    if (!cru) throw new Error('registro cru não encontrado');

    expect(await openJson(cipher, cru.payloadEnc)).toMatchObject(DIARIO);
  });
});

describe('CycleRepository: sem previsão', () => {
  it('a API do repositório não expõe fase, ovulação nem previsão', () => {
    const metodos = Object.getOwnPropertyNames(CycleRepository.prototype);

    expect(metodos.filter((m) => /phase|ovul|predict|fertil|forecast|next|fase|previs/i.test(m))).toEqual([]);
  });

  it('o registro listado não traz nenhum campo calculado além do que foi informado', async () => {
    await ligar();
    await repo.save(DIARIO, AGORA);

    const [registro] = await repo.list();
    const permitidos = ['id', 'entryType', 'occurredOn', 'symptoms', 'energyLevel', 'notes', 'createdAtUtc'];

    expect(Object.keys(registro ?? {}).filter((k) => !permitidos.includes(k))).toEqual([]);
  });
});
