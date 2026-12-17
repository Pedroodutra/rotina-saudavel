#!/usr/bin/env node
// Gera o asset compacto do catálogo TACO (H16, D3-2) a partir do taco4.json.
// Uso: node scripts/build-taco.mjs <caminho/para/taco4.json>
// Saída: src/data/seed/taco.generated.json (versionado no git; formato CatalogAsset
// de src/domain/food-catalog.ts). Regras: "Tr" (traço) = 0; alimento sem kcal fica
// de fora; valores por 100 g; fonte e licença copiadas dos metadados.
//
// Fonte dos dados: Tabela Brasileira de Composição de Alimentos – TACO, 4ª edição
// revisada e ampliada. NEPA/UNICAMP, Campinas – SP, 2011. Licença da TACO:
// "Reprodução parcial ou total permitida, desde que citada a fonte." A citação vai
// dentro do asset (campos `source` e `license`) e aparece na tela de Alimentação.
import { readFileSync, renameSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

/** Mesmo valor de TACO_ASSET_VERSION (src/domain/food-catalog.ts). */
const VERSION = 'taco4@1';
const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const OUT = resolve(ROOT, 'src/data/seed/taco.generated.json');

function fail(message) {
  console.error(`build-taco: ${message}`);
  process.exit(1);
}

const input = process.argv[2];
if (!input) fail('uso: node scripts/build-taco.mjs <caminho/para/taco4.json>');

let taco;
try {
  taco = JSON.parse(readFileSync(resolve(input), 'utf8'));
} catch (err) {
  fail(`não consegui ler ${input}: ${err instanceof Error ? err.message : String(err)}`);
}

const meta = taco?.metadados;
if (!meta?.fonte || !meta?.licenca || !Array.isArray(taco.grupos) || !Array.isArray(taco.alimentos)) {
  fail('o arquivo não tem o formato esperado (metadados.fonte, metadados.licenca, grupos, alimentos).');
}

const groups = taco.grupos.map((g) => g.nome);
const groupIndex = new Map(groups.map((name, i) => [name, i]));

/**
 * Valor de um campo: o número publicado; "Tr" (traço) = 0; sem valor por outro
 * motivo (não analisado, não aplicável, em reavaliação) = `missing`.
 */
function value(food, section, key, missing) {
  const v = food[section]?.[key];
  if (typeof v === 'number' && Number.isFinite(v)) return v;
  if (food.qualificadores?.[key] === 'TRACO') return 0;
  return missing;
}

const foods = [];
for (const food of [...taco.alimentos].sort((a, b) => a.id - b.id)) {
  const kcal = value(food, 'composicao_centesimal', 'energia_kcal', null);
  if (kcal === null || kcal <= 0) continue; // sem kcal: fora do catálogo
  const group = groupIndex.get(food.grupo);
  if (group === undefined) fail(`TACO ${food.id}: grupo desconhecido "${food.grupo}"`);
  foods.push([
    food.id,
    food.descricao.trim(),
    group,
    kcal,
    value(food, 'composicao_centesimal', 'proteina_g', 0),
    value(food, 'composicao_centesimal', 'carboidrato_g', 0),
    value(food, 'composicao_centesimal', 'lipideos_g', 0),
    value(food, 'composicao_centesimal', 'fibra_alimentar_g', null),
    value(food, 'minerais', 'sodio_mg', null),
  ]);
}

// Uma linha por alimento: diff legível no git e saída estável (determinística).
const text =
  '{\n' +
  `"version":${JSON.stringify(VERSION)},\n` +
  `"source":${JSON.stringify(meta.fonte)},\n` +
  `"license":${JSON.stringify(meta.licenca)},\n` +
  `"groups":${JSON.stringify(groups)},\n` +
  '"foods":[\n' +
  foods.map((f) => JSON.stringify(f)).join(',\n') +
  '\n]\n}\n';

// Grava num temporário e renomeia: um erro no meio não deixa o asset pela metade.
const tmp = `${OUT}.tmp`;
writeFileSync(tmp, text, 'utf8');
renameSync(tmp, OUT);
console.log(`build-taco: ${foods.length} alimentos em ${OUT}`);
