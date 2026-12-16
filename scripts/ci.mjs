#!/usr/bin/env node
// CI local, custo zero: roda no seu computador as mesmas etapas que um servidor de CI rodaria.
// Uso: `npm run ci` (tudo) ou `npm run ci -- --fast` (sem build e sem e2e, para o pre-push).
import { spawnSync } from 'node:child_process';

const fast = process.argv.includes('--fast');
const steps = [
  ['lint', 'npm', ['run', 'lint']],
  ['typecheck', 'npm', ['run', 'typecheck']],
  ['testes', 'npm', ['test']],
  ...(fast
    ? []
    : [
        ['build', 'npm', ['run', 'build']],
        ['orçamento de bundle', 'npm', ['run', 'check:bundle']],
        ['e2e offline', 'npm', ['run', 'e2e']],
      ]),
];

const started = Date.now();
for (const [name, cmd, args] of steps) {
  const t0 = Date.now();
  console.log(`\n▶ ${name}`);
  const result = spawnSync(cmd, args, { stdio: 'inherit', shell: process.platform === 'win32' });
  if (result.status !== 0) {
    console.error(`\n✗ CI local falhou em: ${name}`);
    process.exit(result.status ?? 1);
  }
  console.log(`✓ ${name} (${((Date.now() - t0) / 1000).toFixed(1)} s)`);
}
console.log(`\n✓ CI local passou em ${((Date.now() - started) / 1000).toFixed(1)} s`);
