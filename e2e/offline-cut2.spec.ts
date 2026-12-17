import { expect, test, type Page, type Request } from '@playwright/test';

/**
 * Jornada offline do corte 2 (NFR, H10–H15): depois de instalado, o app funciona
 * em modo avião também nos módulos novos — Alimentação, Foco, XP/Nível e Ciclo —
 * sem nenhuma requisição de rede que não seja atendida pelo service worker.
 *
 * O relógio da página é controlado (page.clock) para passar dos blocos de 5 min
 * do Foco sem esperar de verdade (1 XP por bloco completo de 5 min, H13).
 */

/** Só localhost (o vite preview) é permitido; qualquer outro host é vazamento. */
function isExternal(req: Request): boolean {
  const { protocol, hostname } = new URL(req.url());
  if (protocol === 'data:' || protocol === 'blob:') return false;
  return !['localhost', '127.0.0.1', '[::1]'].includes(hostname);
}

/** Checagem de atualização do próprio sw.js feita pelo navegador (offline ela falha; não é do app). */
const isSwUpdateCheck = (req: Request) => new URL(req.url()).pathname === '/sw.js';

async function openTab(page: Page, label: string): Promise<void> {
  const nav = page.getByRole('navigation', { name: 'Seções' });
  await nav.getByRole('button', { name: label, exact: true }).click();
  await expect(nav.getByRole('button', { name: label, exact: true })).toHaveAttribute('aria-current', 'page');
}

async function openSegment(page: Page, group: 'Saúde' | 'Perfil', segment: string): Promise<void> {
  const button = page.getByRole('group', { name: group }).getByRole('button', { name: segment, exact: true });
  await button.click();
  await expect(button).toHaveAttribute('aria-pressed', 'true');
}

test('corte 2: Alimentação, Foco, XP e Ciclo funcionam em modo avião, sem rede', async ({ page, context }) => {
  const external: string[] = [];
  const hitNetwork: string[] = [];
  const pageErrors: string[] = [];
  let installed = false;

  context.on('request', (req) => {
    if (isExternal(req)) external.push(req.url());
  });
  page.on('response', (res) => {
    if (installed && !res.fromServiceWorker() && !isSwUpdateCheck(res.request())) hitNetwork.push(res.url());
  });
  page.on('requestfailed', (req) => {
    if (installed && !isSwUpdateCheck(req)) hitNetwork.push(`${req.url()} (falhou)`);
  });
  page.on('pageerror', (err) => pageErrors.push(err.message));

  // Relógio controlado desde o início (anda sozinho até avançarmos à mão).
  await page.clock.install();

  // 1) Primeira visita com rede: o SW instala e assume o controle.
  await page.goto('/');
  await page.evaluate(async () => {
    await navigator.serviceWorker.ready;
  });
  if (!(await page.evaluate(() => navigator.serviceWorker.controller !== null))) {
    await page.reload();
  }
  await expect.poll(() => page.evaluate(() => navigator.serviceWorker.controller !== null)).toBe(true);
  installed = true;

  // 2) Modo avião e recarga: tudo vem do precache.
  await context.setOffline(true);
  await page.reload();
  await page.getByRole('button', { name: 'Tenho 18 anos ou mais' }).click();

  // 3) Alimentação: cadastrar um alimento e registrar uma refeição.
  await openTab(page, 'Saúde');
  await openSegment(page, 'Saúde', 'Alimentação');
  await expect(page.getByRole('heading', { level: 1, name: 'Alimentação' })).toBeVisible();

  const cadastro = page.getByRole('region', { name: 'Cadastrar alimento' });
  await cadastro.getByLabel('Nome do alimento').fill('Arroz');
  await cadastro.getByLabel('Porção-base').fill('100');
  await cadastro.getByLabel('Unidade').selectOption('g');
  await cadastro.getByLabel('kcal por porção').fill('130');
  await cadastro.getByLabel('Proteína por porção (g)').fill('2,5');
  await cadastro.getByLabel('Carboidrato por porção (g)').fill('28');
  await cadastro.getByLabel('Gordura por porção (g)').fill('0,3');
  await cadastro.getByRole('button', { name: 'Salvar alimento' }).click();
  await expect(page.getByText('Arroz cadastrado.')).toBeVisible();

  const refeicao = page.getByRole('region', { name: 'Registrar refeição' });
  await refeicao.getByLabel('Tipo de refeição').selectOption({ label: 'Almoço' });
  await refeicao.getByLabel('Alimento', { exact: true }).selectOption({ label: 'Arroz' });
  await refeicao.getByLabel('Quantidade').fill('150');
  await refeicao.getByRole('button', { name: 'Adicionar item' }).click();
  await refeicao.getByRole('button', { name: 'Registrar refeição' }).click();
  await expect(page.getByText('Refeição registrada.')).toBeVisible();

  const refeicoesHoje = page.getByRole('region', { name: 'Refeições de hoje' });
  await expect(refeicoesHoje.getByRole('heading', { name: 'Almoço' })).toBeVisible();
  await expect(refeicoesHoje).toContainText('Arroz');
  // 150 g de um alimento com 130 kcal/100 g = 195 kcal.
  await expect(page.getByRole('region', { name: 'Ingestão informada de hoje' })).toContainText('195 kcal');

  // 4) Perfil → Nível começa em 0 XP (água e alimentação não dão XP).
  await openTab(page, 'Perfil');
  await expect(page.getByRole('heading', { level: 1, name: 'Nível' })).toBeVisible();
  await expect(page.getByText('0 XP no total')).toBeVisible();

  // 5) Foco: criar plano, iniciar, pausar, retomar e encerrar.
  await openTab(page, 'Foco');
  await expect(page.getByRole('heading', { level: 1, name: 'Foco' })).toBeVisible();
  const novoPlano = page.getByRole('region', { name: 'Novo plano de foco' });
  await novoPlano.getByLabel('Nome da atividade').fill('Leitura');
  await novoPlano.getByLabel('Duração-alvo (min)').fill('25');
  await novoPlano.getByRole('button', { name: 'Salvar plano' }).click();
  await expect(page.getByText('Plano Leitura criado.')).toBeVisible();

  await page.getByRole('button', { name: 'Iniciar Leitura' }).click();
  await expect(page.getByText('Cronômetro de Leitura iniciado.')).toBeVisible();
  const cronometro = page.getByRole('region', { name: 'Cronômetro' });

  await cronometro.getByRole('button', { name: 'Pausar' }).click();
  await expect(page.getByText('Cronômetro pausado.')).toBeVisible();
  await cronometro.getByRole('button', { name: 'Retomar' }).click();
  await expect(page.getByText('Cronômetro retomado.')).toBeVisible();

  // 10 min de tempo válido (abaixo do alvo de 25 min, então sem confirmação de horário vencido).
  await page.clock.fastForward('10:00');
  await cronometro.getByRole('button', { name: 'Encerrar' }).click();
  await expect(page.getByText(/Sessão de Leitura registrada: 10 min\./)).toBeVisible();
  await expect(page.getByRole('list', { name: 'Total por atividade nesta semana' })).toContainText('Leitura');

  // 6) Perfil → Nível: 10 min = 2 blocos de 5 min = 2 XP.
  await openTab(page, 'Perfil');
  await openSegment(page, 'Perfil', 'Nível');
  await expect(page.getByText('2 XP no total')).toBeVisible();
  await expect(page.getByText('Nível 1', { exact: true })).toBeVisible();

  // 7) Perfil → Ajustes: ligar o Ciclo com o consentimento; o segmento Ciclo aparece.
  const perfil = page.getByRole('group', { name: 'Perfil' });
  await expect(perfil.getByRole('button', { name: 'Ciclo', exact: true })).toHaveCount(0);
  await openSegment(page, 'Perfil', 'Ajustes');
  await expect(page.getByRole('heading', { level: 1, name: 'Ajustes' })).toBeVisible();
  await page.getByRole('button', { name: 'Ligar Ciclo' }).click();
  const consentimento = page.getByRole('dialog', { name: 'Ligar o Ciclo?' });
  await expect(consentimento).toBeVisible();
  await consentimento.getByRole('button', { name: 'Aceitar e ligar' }).click();
  await expect(consentimento).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Desligar Ciclo' })).toBeVisible();
  await expect(perfil.getByRole('button', { name: 'Ciclo', exact: true })).toBeVisible();

  await openSegment(page, 'Perfil', 'Ciclo');
  await expect(page.getByRole('heading', { level: 1, name: 'Ciclo' })).toBeVisible();

  // 8) Os dados sobrevivem a mais uma recarga offline.
  await page.reload();
  await openTab(page, 'Perfil');
  await expect(page.getByRole('group', { name: 'Perfil' }).getByRole('button', { name: 'Ciclo', exact: true })).toBeVisible();
  await expect(page.getByText('2 XP no total')).toBeVisible();
  await openTab(page, 'Saúde');
  await openSegment(page, 'Saúde', 'Alimentação');
  await expect(page.getByRole('region', { name: 'Refeições de hoje' })).toContainText('Arroz');

  // 9) Zero rede depois da instalação; nada para fora de localhost em nenhum momento.
  expect(external).toEqual([]);
  expect(hitNetwork).toEqual([]);
  expect(pageErrors).toEqual([]);
});
