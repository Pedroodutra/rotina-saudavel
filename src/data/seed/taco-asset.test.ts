import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { gzipSync } from 'node:zlib';
import { describe, expect, it } from 'vitest';
import { TACO_ASSET_VERSION, type CatalogAsset } from '../../domain/food-catalog';

/**
 * T-301 (H16, D3-2): asset compacto da TACO.
 * `node scripts/build-taco.mjs <taco4.json>` gera `src/data/seed/taco.generated.json`
 * (formato `CatalogAsset`): 591 alimentos (os 6 sem kcal ficam de fora), "Tr" = 0,
 * macros "não analisado"/"não aplicável" = 0, fibra e sódio sem valor = null.
 */

const AQUI = dirname(fileURLToPath(import.meta.url));
const RAIZ = resolve(AQUI, '../../..');
const ASSET = resolve(AQUI, 'taco.generated.json');
const SCRIPT = resolve(RAIZ, 'scripts/build-taco.mjs');
/** Fonte original (fora do repositório). Os testes do gerador só rodam onde ela existe. */
const TACO_ORIGINAL = '/home/user/igorfz/taco-br/data/taco4.json';
const TEM_ORIGINAL = existsSync(TACO_ORIGINAL);

const FONTE =
  'Tabela Brasileira de Composição de Alimentos – TACO, 4ª edição revisada e ampliada. NEPA – Núcleo de Estudos e Pesquisas em Alimentação / UNICAMP, Campinas – SP, 2011.';
const LICENCA = 'Reprodução parcial ou total permitida, desde que citada a fonte.';

const GRUPOS_TACO = [
  'Cereais e derivados',
  'Verduras, hortaliças e derivados',
  'Frutas e derivados',
  'Gorduras e óleos',
  'Pescados e frutos do mar',
  'Carnes e derivados',
  'Leite e derivados',
  'Bebidas (alcoólicas e não alcoólicas)',
  'Ovos e derivados',
  'Produtos açucarados',
  'Miscelâneas',
  'Outros alimentos industrializados',
  'Alimentos preparados',
  'Leguminosas e derivados',
  'Nozes e sementes',
];

/** Alimentos da TACO sem kcal (ficam fora do catálogo). */
const SEM_KCAL = [450, 457, 458, 516, 517, 591];
/** Óleos e azeites: proteína e carboidrato "não aplicável" na TACO ⇒ 0 no asset. */
const OLEOS_SEM_PROTEINA_NEM_CARBO = [259, 260, 267, 268, 269, 270, 271, 272];
/** "Cana, aguardente": proteína, gordura e carboidrato "não analisado" ⇒ 0 no asset. */
const AGUARDENTE = 472;

type Linha = CatalogAsset['foods'][number];

function lerAsset(): CatalogAsset {
  if (!existsSync(ASSET)) throw new Error(`asset ausente: ${ASSET} (rode scripts/build-taco.mjs)`);
  return JSON.parse(readFileSync(ASSET, 'utf8')) as CatalogAsset;
}

function linha(asset: CatalogAsset, id: number): Linha {
  const row = asset.foods.find((f) => f[0] === id);
  if (!row) throw new Error(`alimento TACO ${id} ausente do asset`);
  return row;
}

function rodarGerador(...args: string[]): void {
  execFileSync(process.execPath, [SCRIPT, ...args], { cwd: RAIZ, stdio: 'pipe' });
}

describe('taco.generated.json: metadados', () => {
  it('o asset existe em src/data/seed/taco.generated.json', () => {
    expect(existsSync(ASSET)).toBe(true);
  });

  it(`a versão do asset é ${TACO_ASSET_VERSION}`, () => {
    expect(lerAsset().version).toBe(TACO_ASSET_VERSION);
  });

  it('a fonte é a citação da TACO copiada dos metadados', () => {
    expect(lerAsset().source).toBe(FONTE);
  });

  it('a licença é a dos metadados da TACO (reprodução com citação da fonte)', () => {
    expect(lerAsset().license).toBe(LICENCA);
  });

  it('os grupos são os 15 grupos da TACO, sem repetição', () => {
    const { groups } = lerAsset();
    expect(new Set(groups).size).toBe(groups.length);
    expect([...groups].sort()).toEqual([...GRUPOS_TACO].sort());
  });
});

describe('taco.generated.json: alimentos', () => {
  it('tem 591 alimentos (597 da TACO menos os 6 sem kcal)', () => {
    expect(lerAsset().foods).toHaveLength(591);
  });

  it('nenhum alimento sem kcal entra (iogurte de abacaxi, dois leites, dois sais, coco verde)', () => {
    const ids = new Set(lerAsset().foods.map((f) => f[0]));
    for (const id of SEM_KCAL) expect(ids.has(id), `TACO ${id}`).toBe(false);
  });

  it('os ids são únicos e em ordem crescente (saída estável)', () => {
    const ids = lerAsset().foods.map((f) => f[0]);
    expect(new Set(ids).size).toBe(ids.length);
    expect(ids).toEqual([...ids].sort((a, b) => a - b));
  });

  it('toda linha tem 9 posições: id, descrição, grupo válido, kcal > 0, macros ≥ 0, fibra e sódio número ≥ 0 ou null', () => {
    const asset = lerAsset();
    expect(asset.foods.length).toBeGreaterThan(0);
    for (const f of asset.foods) {
      const [id, nome, grupo, kcal, prot, carbo, gord, fibra, sodio] = f;
      expect(f, `TACO ${id}`).toHaveLength(9);
      expect(Number.isInteger(id)).toBe(true);
      expect(nome.trim(), `TACO ${id}`).not.toBe('');
      expect(asset.groups[grupo], `TACO ${id}`).toBeDefined();
      expect(kcal, `TACO ${id}`).toBeGreaterThan(0);
      for (const v of [prot, carbo, gord]) {
        expect(Number.isFinite(v), `TACO ${id}`).toBe(true);
        expect(v, `TACO ${id}`).toBeGreaterThanOrEqual(0);
      }
      for (const v of [fibra, sodio]) {
        if (v !== null) expect(v, `TACO ${id}`).toBeGreaterThanOrEqual(0);
      }
    }
  });

  it('"Arroz, tipo 1, cozido" (TACO 3) = 128 kcal, 2,5 g de proteína, 28,1 g de carboidrato e 0,2 g de gordura por 100 g', () => {
    const asset = lerAsset();
    const [, nome, grupo, kcal, prot, carbo, gord, fibra, sodio] = linha(asset, 3);
    expect(nome).toBe('Arroz, tipo 1, cozido');
    expect(asset.groups[grupo]).toBe('Cereais e derivados');
    expect([kcal, prot, carbo, gord, fibra, sodio]).toEqual([128, 2.5, 28.1, 0.2, 1.6, 1]);
  });

  it('o ovo do aceite (TACO 488) tem 146 kcal, 13,3/0,6/9,5 g e 146 mg de sódio', () => {
    const asset = lerAsset();
    const [, nome, grupo, kcal, prot, carbo, gord, , sodio] = linha(asset, 488);
    expect(nome).toBe('Ovo, de galinha, inteiro, cozido/10minutos');
    expect(asset.groups[grupo]).toBe('Ovos e derivados');
    expect([kcal, prot, carbo, gord, sodio]).toEqual([146, 13.3, 0.6, 9.5, 146]);
  });

  it('"Feijão, carioca, cozido" (TACO 561) está no grupo das leguminosas', () => {
    const asset = lerAsset();
    const [, nome, grupo] = linha(asset, 561);
    expect(nome).toBe('Feijão, carioca, cozido');
    expect(asset.groups[grupo]).toBe('Leguminosas e derivados');
  });

  it('traço (Tr) na gordura vira 0: "Milho, amido, cru" (TACO 42)', () => {
    expect(linha(lerAsset(), 42)[6]).toBe(0);
  });

  it('traço (Tr) no sódio vira 0, e não null: "Milho, fubá, cru" (TACO 43)', () => {
    expect(linha(lerAsset(), 43)[8]).toBe(0);
  });

  it('fibra "não aplicável" fica null (o ovo não tem fibra informada)', () => {
    expect(linha(lerAsset(), 488)[7]).toBeNull();
  });

  it('sódio "não analisado" fica null: "Azeite, de dendê" (TACO 259)', () => {
    expect(linha(lerAsset(), 259)[8]).toBeNull();
  });

  it('óleos e azeites sem proteína nem carboidrato na TACO ficam com 0 nesses macros', () => {
    const asset = lerAsset();
    for (const id of OLEOS_SEM_PROTEINA_NEM_CARBO) {
      const f = linha(asset, id);
      expect([f[4], f[5]], `TACO ${id}`).toEqual([0, 0]);
      expect(f[3], `TACO ${id}`).toBe(884);
    }
  });

  it('"Cana, aguardente" (TACO 472) tem kcal e os três macros "não analisado" = 0', () => {
    const f = linha(lerAsset(), AGUARDENTE);
    expect(f[1]).toBe('Cana, aguardente');
    expect([f[3], f[4], f[5], f[6]]).toEqual([216, 0, 0, 0]);
  });
});

describe('taco.generated.json: tamanho', () => {
  it('ocupa no máximo 15 KB com gzip', () => {
    if (!existsSync(ASSET)) throw new Error('asset ausente');
    expect(gzipSync(readFileSync(ASSET)).length).toBeLessThanOrEqual(15 * 1024);
  });
});

describe.skipIf(!TEM_ORIGINAL)('scripts/build-taco.mjs', () => {
  it('rodar duas vezes gera o mesmo arquivo, igual ao versionado no git (determinístico)', { timeout: 60_000 }, () => {
    const versionado = existsSync(ASSET) ? readFileSync(ASSET, 'utf8') : undefined;
    rodarGerador(TACO_ORIGINAL);
    const primeira = readFileSync(ASSET, 'utf8');
    rodarGerador(TACO_ORIGINAL);
    const segunda = readFileSync(ASSET, 'utf8');
    expect(segunda).toBe(primeira);
    expect(versionado).toBe(primeira);
  });

  it('com um caminho inexistente, sai com erro e não mexe no asset', { timeout: 60_000 }, () => {
    const antes = existsSync(ASSET) ? readFileSync(ASSET, 'utf8') : undefined;
    expect(() => rodarGerador(resolve(RAIZ, 'nao-existe/taco4.json'))).toThrow();
    const depois = existsSync(ASSET) ? readFileSync(ASSET, 'utf8') : undefined;
    expect(depois).toBe(antes);
  });
});
