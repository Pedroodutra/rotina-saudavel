#!/usr/bin/env node
// Orçamento de bundle (NFR): o JS inicial (entrada do index.html + imports
// estáticos, sem chunks carregados sob demanda) precisa ficar ≤ 300 KB gzip.
// Corte 3 (H16): o catálogo da TACO tem de ser um chunk próprio, carregado sob
// demanda, e nunca fazer parte do JS inicial.
// Uso: npm run build && npm run check:bundle
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { gzipSync } from 'node:zlib';

const DIST = 'dist';
const LIMIT_KB = 300;

const manifestPath = join(DIST, '.vite', 'manifest.json');
if (!existsSync(manifestPath)) {
  console.error(`Não achei ${manifestPath}. Rode "npm run build" antes.`);
  process.exit(1);
}
const manifest = JSON.parse(readFileSync(manifestPath, 'utf8'));

const entries = Object.entries(manifest).filter(([, chunk]) => chunk.isEntry);
if (entries.length === 0) {
  console.error('Nenhum ponto de entrada no manifesto do Vite.');
  process.exit(1);
}

// Fecho dos imports estáticos a partir das entradas.
const files = new Set();
const visit = (key) => {
  const chunk = manifest[key];
  if (!chunk || files.has(chunk.file)) return;
  files.add(chunk.file);
  for (const dep of chunk.imports ?? []) visit(dep);
};
for (const [key] of entries) visit(key);

// A TACO precisa existir como chunk sob demanda e ficar fora do fecho inicial.
const TACO_SRC = 'src/data/seed/taco.generated.json';
const taco = manifest[TACO_SRC];
if (!taco || !taco.isDynamicEntry) {
  console.error(`O catálogo da TACO (${TACO_SRC}) não virou um chunk sob demanda no manifesto do Vite.`);
  process.exit(1);
}
if (files.has(taco.file)) {
  console.error(`O chunk da TACO (${taco.file}) entrou no JS inicial; ele deve ser carregado só sob demanda.`);
  process.exit(1);
}
const tacoKb = gzipSync(readFileSync(join(DIST, taco.file)), { level: 9 }).length / 1024;
console.log(`${tacoKb.toFixed(1).padStart(8)} KB  ${taco.file} (TACO, sob demanda, fora do inicial)`);

let total = 0;
for (const file of [...files].filter((f) => f.endsWith('.js')).sort()) {
  const gz = gzipSync(readFileSync(join(DIST, file)), { level: 9 }).length;
  total += gz;
  console.log(`${(gz / 1024).toFixed(1).padStart(8)} KB  ${file}`);
}
const totalKb = total / 1024;
console.log(`${totalKb.toFixed(1).padStart(8)} KB  total JS inicial (gzip), limite ${LIMIT_KB} KB`);
if (totalKb > LIMIT_KB) {
  console.error(`Orçamento de bundle estourado: ${totalKb.toFixed(1)} KB > ${LIMIT_KB} KB.`);
  process.exit(1);
}
