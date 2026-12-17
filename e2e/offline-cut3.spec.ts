import { expect, test, type Page, type Request } from '@playwright/test';

/**
 * Jornada offline do corte 3 (NFR, H16–H24): depois de instalado, o app funciona
 * em modo avião também nas peças novas — cadastro inicial com o Balanço, catálogo
 * da TACO, assistente de treino, execução com descanso, fim do treino com água e
 * a notificação do dia — sem nenhuma requisição de rede que não seja atendida
 * pelo service worker.
 *
 * O relógio da página começa numa segunda-feira às 10:00 (page.clock), para o
 * treino de seg/qua/sex do assistente cair no dia. O tempo corre normalmente.
 */

/** Segunda-feira, 14/12/2026, 10:00 no fuso do navegador. */
const SEGUNDA_10H = new Date(2026, 11, 14, 10, 0, 0);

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

/** "mm:ss" → segundos. */
function seconds(text: string): number {
  const match = /(\d{2}):(\d{2})/.exec(text);
  if (!match) throw new Error(`cronômetro sem mm:ss: "${text}"`);
  return Number(match[1]) * 60 + Number(match[2]);
}

test('corte 3: TACO, cadastro inicial, assistente, execução, água e notificação em modo avião', async ({ page, context }) => {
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

  await page.clock.install({ time: SEGUNDA_10H });

  // 1) Primeira visita com rede: o SW instala e assume o controle.
  await page.goto('/');
  await page.evaluate(async () => {
    await navigator.serviceWorker.ready;
  });
  if (!(await page.evaluate(() => navigator.serviceWorker.controller !== null))) {
    await page.reload();
  }
  await expect.poll(() => page.evaluate(() => navigator.serviceWorker.controller !== null)).toBe(true);

  // O SW publicado trata o toque na notificação (H21). Lido ainda com rede, fora da página.
  const swSource = await (await page.request.get('/sw.js')).text();
  expect(swSource).toContain('notificationclick');
  installed = true;

  // 2) Modo avião e recarga: tudo vem do precache.
  await context.setOffline(true);
  await page.reload();
  await page.getByRole('button', { name: 'Tenho 18 anos ou mais' }).click();

  // 3) Cadastro inicial (H17): altura, ano, peso, sexo; atividade pulada; "Ligar o Balanço".
  const main = page.getByRole('main');
  const passo = async (titulo: string, preencher: () => Promise<void>) => {
    await expect(main.getByRole('heading', { level: 2, name: titulo })).toBeVisible();
    await preencher();
    await main.getByRole('button', { name: 'Continuar' }).click();
  };
  await passo('Sua altura', () => main.getByLabel('Altura (cm)').fill('170'));
  await passo('Ano de nascimento', () => main.getByLabel('Ano de nascimento').fill('1990'));
  await passo('Seu peso', () => main.getByLabel('Peso (kg)').fill('72,5'));
  await passo('Sexo usado na fórmula', () => main.getByRole('radio', { name: 'Feminino' }).check());
  await expect(main.getByRole('heading', { level: 2, name: 'Nível de atividade do dia a dia' })).toBeVisible();
  await main.getByRole('button', { name: 'Pular' }).click();
  await expect(main.getByRole('heading', { level: 2, name: 'O Balanço' })).toBeVisible();
  await main.getByRole('button', { name: 'Ligar o Balanço' }).click();
  await expect(main.getByRole('button', { name: 'Ligar o Balanço' })).toHaveCount(0);

  // Perfil → Balanço já existe.
  await openTab(page, 'Perfil');
  await expect(page.getByRole('group', { name: 'Perfil' }).getByRole('button', { name: 'Balanço', exact: true })).toBeVisible();

  // 4) Alimentação (H16): "arroz" → "Arroz, tipo 1, cozido", 100 g = 128 kcal.
  await openTab(page, 'Saúde');
  await openSegment(page, 'Saúde', 'Alimentação');
  await expect(page.getByRole('heading', { level: 1, name: 'Alimentação' })).toBeVisible();
  await expect(page.getByText('Fonte: TACO/NEPA-UNICAMP').first()).toBeVisible();
  const refeicao = page.getByRole('region', { name: 'Registrar refeição' });
  await refeicao.getByLabel(/buscar alimento/i).fill('arroz');
  await refeicao.getByRole('button', { name: /^Arroz, tipo 1, cozido/ }).click();
  await refeicao.getByLabel(/^quantidade em gramas/i).fill('100');
  await expect(refeicao).toContainText('128 kcal');
  await refeicao.getByRole('button', { name: /adicionar à refeição/i }).click();
  await expect(refeicao.getByRole('list', { name: 'Itens da refeição' })).toContainText('Arroz, tipo 1, cozido');
  await refeicao.getByRole('button', { name: 'Registrar refeição', exact: true }).click();
  await expect(page.getByText('Refeição registrada.')).toBeVisible();
  await expect(page.getByRole('region', { name: 'Ingestão informada de hoje' })).toContainText('128 kcal');

  // 5) Treino (H18): assistente com 3×/semana (seg, qua, sex), divisão A, Peito, um exercício.
  await openTab(page, 'Treino');
  const assistente = page.getByRole('region', { name: /assistente de treino/i });
  await expect(assistente.getByRole('heading', { level: 2, name: /quantas vezes por semana/i })).toBeVisible();
  await assistente.getByLabel('Vezes por semana', { exact: true }).selectOption('3');
  for (const dia of [/^seg/i, /^qua/i, /^sex/i]) await assistente.getByRole('checkbox', { name: dia }).check();
  await assistente.getByRole('button', { name: 'Continuar', exact: true }).click();
  await expect(assistente.getByRole('heading', { level: 2, name: /divisão/i })).toBeVisible();
  await assistente.getByRole('radio', { name: /^A\b/ }).check();
  await assistente.getByRole('button', { name: 'Continuar', exact: true }).click();
  await expect(assistente.getByRole('heading', { level: 2, name: /grupamentos do treino A/i })).toBeVisible();
  await assistente.getByRole('checkbox', { name: /^Peito$/i }).check();
  await assistente.getByRole('button', { name: 'Continuar', exact: true }).click();
  await expect(assistente.getByRole('heading', { level: 2, name: /exercícios do treino A/i })).toBeVisible();
  await assistente.getByRole('checkbox', { name: /^Supino reto com barra/i }).check();
  await assistente.getByRole('button', { name: 'Continuar', exact: true }).click();
  await expect(assistente.getByRole('heading', { level: 2, name: /resumo/i })).toBeVisible();
  await assistente.getByRole('button', { name: 'Criar treino', exact: true }).click();

  // 6) Execução (H20): iniciar, registrar uma série, "+30 s" no descanso e concluir.
  const proxima = page.getByRole('region', { name: /próxima sessão/i });
  await proxima.getByRole('button', { name: 'Iniciar treino A' }).click();
  const supino = page.getByRole('group', { name: 'Supino reto com barra' });
  await supino.getByRole('spinbutton', { name: /carga/i }).fill('20');
  await supino.getByRole('spinbutton', { name: /repetições/i }).fill('10');
  await supino.getByRole('button', { name: /registrar série/i }).click();

  const timer = page.getByRole('timer', { name: 'Descanso' });
  await expect(timer).toBeVisible();
  // Pausa para ler um valor estável; "+30 s" soma exatamente 30 s a ele.
  await page.getByRole('button', { name: 'Pausar', exact: true }).click();
  await expect(page.getByRole('button', { name: 'Retomar', exact: true })).toBeVisible();
  const antes = seconds((await timer.textContent()) ?? '');
  expect(antes).toBeGreaterThan(60);
  expect(antes).toBeLessThanOrEqual(90);
  await page.getByRole('button', { name: /\+\s*30\s*s/ }).click();
  await expect.poll(async () => seconds((await timer.textContent()) ?? '')).toBe(antes + 30);
  await page.getByRole('button', { name: 'Retomar', exact: true }).click();

  await page.getByRole('button', { name: 'Concluir treino', exact: true }).click();
  const confirmacao = page.getByRole('dialog');
  await confirmacao.getByRole('button', { name: /confirmar/i }).click();
  await expect(confirmacao).toHaveCount(0);

  // 7) Fim do treino (H24): somar 500 ml de água.
  const fim = page.getByRole('region', { name: /fim do treino/i });
  await expect(fim).toBeVisible();
  await fim.getByRole('group', { name: /quanto de água você bebeu no treino/i }).getByRole('button', { name: '500 ml', exact: true }).click();

  await openTab(page, 'Saúde');
  await openSegment(page, 'Saúde', 'Água');
  await expect(page.locator('.summary__value')).toContainText('500 ml');

  // 8) Notificação do dia (H21): permissão concedida pelo contexto e barra ligada.
  await context.grantPermissions(['notifications']);
  const barra = page.getByRole('region', { name: 'Barra de notificações' });
  await barra.getByRole('button', { name: 'Mostrar na barra de notificações' }).click();
  await expect(barra.getByText('Notificação mostrada na barra.')).toBeVisible();
  await expect(barra.getByRole('button', { name: 'Tirar da barra de notificações' })).toBeVisible();
  const notificacoes = await page.evaluate(async () => {
    const reg = await navigator.serviceWorker.ready;
    return (await reg.getNotifications()).map((n) => ({
      title: n.title,
      actions: ((n as Notification & { actions?: readonly unknown[] }).actions ?? []).length,
    }));
  });
  expect(notificacoes).toHaveLength(1);
  // "Esconder detalhes" vem ligado por padrão (privacidade): só "Rotina", com os 2 botões.
  expect(notificacoes[0]).toEqual({ title: 'Rotina', actions: 2 });

  // 9) Os dados sobrevivem a mais uma recarga offline.
  await page.reload();
  await expect(page.getByRole('heading', { level: 1 }).first()).toBeVisible();
  await expect(page.getByRole('button', { name: 'Ligar o Balanço' })).toHaveCount(0);
  await openTab(page, 'Saúde');
  await openSegment(page, 'Saúde', 'Água');
  await expect(page.locator('.summary__value')).toContainText('500 ml');
  await expect(page.getByRole('button', { name: 'Tirar da barra de notificações' })).toBeVisible();
  await openSegment(page, 'Saúde', 'Alimentação');
  await expect(page.getByRole('region', { name: 'Ingestão informada de hoje' })).toContainText('128 kcal');
  await openTab(page, 'Treino');
  await expect(page.getByRole('region', { name: /assistente de treino/i })).toHaveCount(0);
  await expect(page.getByRole('region', { name: /próxima sessão/i })).toBeVisible();
  await openTab(page, 'Perfil');
  await expect(page.getByRole('group', { name: 'Perfil' }).getByRole('button', { name: 'Balanço', exact: true })).toBeVisible();

  // 10) Zero rede depois da instalação; nada para fora de localhost em nenhum momento.
  expect(external).toEqual([]);
  expect(hitNetwork).toEqual([]);
  expect(pageErrors).toEqual([]);
});
