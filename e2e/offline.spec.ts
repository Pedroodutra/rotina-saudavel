import { expect, test, type Request } from '@playwright/test';

const TABS = ['Hoje', 'Treino', 'Saúde', 'Foco', 'Perfil'] as const;

/** Só localhost (o vite preview) é permitido; qualquer outro host é vazamento. */
function isExternal(req: Request): boolean {
  const { protocol, hostname } = new URL(req.url());
  if (protocol === 'data:' || protocol === 'blob:') return false;
  return !['localhost', '127.0.0.1', '[::1]'].includes(hostname);
}

test('H1: depois de aberto uma vez, o app funciona inteiro em modo avião', async ({ page, context }) => {
  const external: string[] = [];
  const hitNetwork: string[] = [];
  let installed = false;
  const pageErrors: string[] = [];

  // A checagem de atualização do próprio sw.js é feita pelo navegador a cada
  // navegação (é assim que o H1 descobre versões novas); offline ela falha e
  // não conta como requisição do app.
  const isSwUpdateCheck = (req: Request) => new URL(req.url()).pathname === '/sw.js';

  context.on('request', (req) => {
    if (isExternal(req)) external.push(req.url());
  });
  // Após a instalação, toda resposta da página tem de vir do service worker.
  page.on('response', (res) => {
    if (installed && !res.fromServiceWorker() && !isSwUpdateCheck(res.request())) hitNetwork.push(res.url());
  });
  page.on('requestfailed', (req) => {
    if (installed && !isSwUpdateCheck(req)) hitNetwork.push(`${req.url()} (falhou)`);
  });
  page.on('pageerror', (err) => pageErrors.push(err.message));

  // 1) Primeira visita com rede: o SW instala e assume o controle.
  await page.goto('/');
  await page.evaluate(async () => {
    await navigator.serviceWorker.ready;
  });
  if (!(await page.evaluate(() => navigator.serviceWorker.controller !== null))) {
    // Primeira carga não é controlada até o clients.claim(); um reload garante.
    await page.reload();
  }
  await expect.poll(() => page.evaluate(() => navigator.serviceWorker.controller !== null)).toBe(true);
  installed = true;

  // 2) Modo avião e recarga: tudo vem do precache.
  await context.setOffline(true);
  await page.reload();

  // 3) Portão 18+.
  await page.getByRole('button', { name: 'Tenho 18 anos ou mais' }).click();

  // 3b) Cadastro inicial do corte 3 (H17): pula as medidas e não liga o Balanço.
  // Cada volta espera o passo aparecer ("Pular" ou "Agora não") e, depois de pular,
  // espera o título h2 do passo mudar antes de seguir (sem `isVisible()` instantâneo).
  const main = page.getByRole('main');
  const agoraNao = main.getByRole('button', { name: /agora não/i });
  const pular = main.getByRole('button', { name: 'Pular' });
  const tituloDoPasso = main.getByRole('heading', { level: 2 }).first();
  for (let i = 0; i < 10; i++) {
    await expect(pular.or(agoraNao).first()).toBeVisible();
    if (await agoraNao.isVisible()) break;
    const titulo = await tituloDoPasso.textContent();
    await pular.click();
    await expect(async () => {
      expect((await agoraNao.isVisible()) || (await tituloDoPasso.textContent()) !== titulo).toBe(true);
    }).toPass();
  }
  await expect(agoraNao).toBeVisible();
  await agoraNao.click();

  // 4) Todas as abas abrem sem erro.
  const nav = page.getByRole('navigation', { name: 'Seções' });
  for (const label of TABS) {
    await nav.getByRole('button', { name: label, exact: true }).click();
    await expect(nav.getByRole('button', { name: label, exact: true })).toHaveAttribute('aria-current', 'page');
    await expect(page.getByRole('main').getByRole('heading', { level: 1 }).first()).toBeVisible();
    await expect(page.getByText('Em construção.')).toHaveCount(0);
  }

  // 5) Registro de água offline (configura a janela e usa o registro rápido).
  await nav.getByRole('button', { name: 'Saúde', exact: true }).click();
  await page.getByRole('group', { name: 'Saúde' }).getByRole('button', { name: 'Água', exact: true }).click();
  await page.getByRole('button', { name: 'Salvar' }).click();
  await expect(page.getByText('Configuração salva.')).toBeVisible();
  await page.getByRole('button', { name: 'Registrar 250 ml' }).click();
  await expect(page.getByText('250 ml registrados.')).toBeVisible();
  await expect(page.getByText('250 ml', { exact: false }).first()).toBeVisible();

  // O registro sobrevive a mais uma recarga offline.
  await page.reload();
  await nav.getByRole('button', { name: 'Saúde', exact: true }).click();
  await page.getByRole('group', { name: 'Saúde' }).getByRole('button', { name: 'Água', exact: true }).click();
  await expect(page.locator('.summary__value')).toContainText('250 ml');

  // 6) Zero rede: nada para fora de localhost em nenhum momento, e nada após a
  //    instalação que não tenha sido atendido pelo service worker.
  expect(external).toEqual([]);
  expect(hitNetwork).toEqual([]);
  expect(pageErrors).toEqual([]);
});
