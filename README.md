# Rotina Saudável

App web instalável (PWA) para organizar **água, remédios, treino, alimentação, foco, ciclo
menstrual (opcional), XP/nível e balanço energético estimado (opcional)**. Funciona 100% offline:
depois de aberto uma vez, roda em modo avião, e os dados ficam só no aparelho (IndexedDB).
Não tem servidor, conta nem rastreamento. É destinado a pessoas com 18 anos ou mais e não
dá orientação médica.

## Como rodar

Requer Node 22.

```bash
npm i               # instala as dependências
npm run dev         # servidor de desenvolvimento (http://localhost:5173)
npm test            # testes unitários e de tela (vitest)
```

Outros comandos:

| Comando | O que faz |
| --- | --- |
| `npm run lint` / `npm run typecheck` | ESLint e TypeScript |
| `npm run build` | build de produção em `dist/` (com service worker) |
| `npm run preview` | serve o build localmente |
| `npm run check:bundle` | falha se o JS inicial passar de 300 KB gzip ou se o catálogo da TACO entrar no JS inicial (rode depois do build) |
| `npm run e2e` | Playwright: jornadas offline sobre o build (`e2e/offline.spec.ts` do corte 1, `e2e/offline-cut2.spec.ts` com Alimentação, Foco, XP e Ciclo, e `e2e/offline-cut3.spec.ts` com TACO, cadastro inicial, assistente, execução do treino, água e notificação); rode `npm run build` antes |
| `npm run icons` | regenera os ícones PNG de `public/icons/` |

Para o e2e, instale o navegador uma vez com `npx playwright install chromium`. Se o download
não for possível, aponte para um Chromium já instalado com
`PLAYWRIGHT_CHROMIUM_PATH=/caminho/do/chrome npm run e2e`.

## Arquitetura

- `src/domain/` — regras puras em TypeScript (água, recorrência, remédios, treino, alimentação, foco, ciclo, XP, energia e calibração, consentimentos, `.ics`, alarme, backup); sem DOM nem banco.
- `src/data/` — persistência com Dexie (IndexedDB), cifra de campos e serviços de backup/exclusão.
- `src/ui/` — telas em Preact com 5 abas por estado local (sem roteador): **Hoje · Treino · Saúde** (Água, Alimentação, Remédios) **· Foco · Perfil** (Nível, Ciclo, Balanço, Ajustes); dados injetados por props.
- Banco Dexie na versão 2: a v1 não foi alterada; a v2 só acrescenta as tabelas novas, e o `upgrade` lança o XP retroativo dos treinos já concluídos (idempotente, pela `reward_key`).
- Banco Dexie na versão 3 (corte 3): de novo só tabelas novas, sem mexer nas antigas e sem `upgrade`. Por isso quem atualiza do corte 2 não perde nada.
- `src/pwa/` — registro do service worker (Workbox via `vite-plugin-pwa`), atualização só quando a pessoa toca em "Atualizar".
- Fronteiras checadas pelo ESLint: o domínio não importa dados/UI; dados não importam UI.

### CI local (custo zero)

A CI roda no seu computador, sem GitHub Actions:

- `npm run ci` — lint, typecheck, testes, build, orçamento de bundle e e2e offline.
- `npm run ci -- --fast` — só lint, typecheck e testes.
- Um gancho `pre-push` (em `.githooks/`, ativado sozinho pelo `npm install`) roda a versão rápida
  antes de cada `git push`. Para pular uma vez: `git push --no-verify`.
- O e2e precisa do Chromium do Playwright uma vez: `npx playwright install chromium`.

O workflow `.github/workflows/ci.yml` continua no repositório, mas só roda se você mandar
(Actions → CI → Run workflow), então não consome minutos.

## Deploy grátis (repositório privado)

O app é estático: basta publicar a pasta `dist`. Nenhum segredo é necessário.

### Cloudflare Pages (recomendado)

1. Entre em <https://dash.cloudflare.com> → **Workers & Pages** → **Create** → aba **Pages** →
   **Connect to Git**.
2. Autorize o GitHub e escolha **somente** este repositório (privado funciona no plano grátis).
3. Em *Set up builds and deployments*:
   - **Framework preset:** None
   - **Build command:** `npm run build`
   - **Build output directory:** `dist`
4. Em **Environment variables**, adicione `NODE_VERSION` = `22`.
5. **Save and Deploy**. Cada push na branch principal publica de novo; pull requests ganham
   uma URL de prévia. O endereço final é `https://<projeto>.pages.dev` (HTTPS, exigido para o PWA).

### Alternativa: Netlify

1. <https://app.netlify.com> → **Add new site** → **Import an existing project** → GitHub →
   escolha o repositório.
2. **Build command:** `npm run build` · **Publish directory:** `dist`.
3. Em **Site configuration → Environment variables**, adicione `NODE_VERSION` = `22`.
4. **Deploy**. O endereço fica `https://<site>.netlify.app`.

> A nova versão publicada aparece no app como "Nova versão disponível" e só é aplicada
> quando a pessoa toca em **Atualizar**.

## Instalar no celular

- **Android (Chrome):** abra o endereço → menu ⋮ → **Instalar app** (ou "Adicionar à tela
  inicial"). Abra uma vez com internet; depois funciona offline.
- **iPhone (Safari):** abra o endereço no Safari → botão **Compartilhar** → **Adicionar à Tela
  de Início** → **Adicionar**. Abra pelo ícone uma vez com internet.

## Módulos do corte 2

> **Tudo o que o app calcula sobre energia é estimativa populacional.** As fórmulas valem
> para médias de grupos e podem errar bastante para uma pessoa. O app **não** recomenda meta,
> déficit, superávit nem piso calórico, **não** prevê perda de peso e **não** dá orientação
> médica ou nutricional. Condições de saúde, gravidez/lactação ou orientação profissional
> prevalecem sobre qualquer número mostrado aqui.

### Alimentação (Saúde → Alimentação)

- Catálogo **próprio** de alimentos (sem base externa): nome, porção-base em g, ml ou unidade,
  e kcal, proteína, carboidrato e gordura por porção. Os valores vêm do rótulo, digitados por você.
- Refeições (café da manhã, almoço, lanche, jantar ou nome livre) com vários itens. Cada item
  guarda uma cópia dos valores nutricionais: editar o alimento depois não muda o diário antigo.
- Modelos de refeição (registrar de novo com um toque), totais da **ingestão informada** por dia
  e por semana e metas manuais opcionais.
- Botão **Dia completo**: só os dias marcados entram na calibração do Balanço (dia sem marcação
  não é tratado como "comi pouco").

### Foco (aba Foco)

- Planos de atividade com duração-alvo, dias da semana e meta semanal opcional.
- Iniciar, pausar, retomar e encerrar; um cronômetro por vez. Tempo válido = duração − pausas.
- Se você reabre o app depois do horário-alvo com a sessão ativa, o app **não** encerra sozinho:
  você escolhe registrar até o alvo, ajustar o horário final ou descartar.
- Histórico da semana por atividade, comparado com a meta semanal.

### XP e nível (Perfil → Nível)

- Treino concluído: **40 XP** por ocorrência. Foco: **1 XP por bloco completo de 5 min** de tempo
  válido, contado até a duração-alvo, com teto de **12 XP (60 min) por atividade por dia**.
- Água, alimentação, remédios, ciclo e balanço **não** dão XP. Excluir uma sessão premiada lança
  um estorno; o histórico de XP só cresce (lançamentos e estornos).
- Nível n começa em `floor(100 × (n − 1)^1,5)` XP. O nível nunca cai por inatividade e não há
  sequência punitiva. A tela mostra também o percentual semanal de planos cumpridos.

### Ciclo menstrual (opcional; Perfil → Ajustes → Ligar Ciclo)

- Desligado por padrão. Ao ligar, aparece uma explicação e um **consentimento separado**, gravado
  com data e versão do texto; o segmento **Ciclo** passa a aparecer em Perfil.
- Registro descritivo: início do sangramento, sintomas, energia de 1 a 5 e observação, tudo
  **cifrado no aparelho**. Não prevê ovulação nem fase, não muda o treino e não recomenda nada.
- Desligar só esconde a área; excluir apaga os dados do ciclo e o consentimento.

### Balanço energético estimado (opcional; Perfil → Ajustes → Ligar Balanço)

Também pede consentimento próprio. Peso, altura, ano de nascimento e sexo usado na fórmula são
opcionais e cifrados; sem eles, a estimativa não é calculada e o app diz o que falta. Cada
número mostra **fonte, premissas, margem e versão do modelo** (`energy-model@1`).

| Parte | Como é estimada | Fonte | Margem exibida |
| --- | --- | --- | --- |
| Gasto em repouso | `10×kg + 6,25×cm − 5×idade + 5` (masc.) ou `− 161` (fem.) | Mifflin-St Jeor (1990) | ±10% |
| Atividade do dia a dia | Fator escolhido por você: 1,2 (sentada), 1,4 (em pé/andando), 1,6 (trabalho físico) | Fatores de atividade usuais | entra na faixa do repouso |
| Gasto do treino | **Por série**: tempo de trabalho (`reps × s/rep`, padrão 3 s, ou a duração registrada) e descanso real entre séries (limitado a 2× o planejado); MET vigoroso se RIR ≤ 2 ou carga ≥ 80% do melhor e1RM, moderado nos demais, leve no aquecimento, 1,5 no descanso; `kcal = Σ (MET − 1) × kg × horas` | METs do *2024 Adult Compendium of Physical Activities* | ±25% |
| Balanço do dia | `ingestão informada − (repouso × fator + treinos)`, mostrado como faixa mínimo–máximo e com o rótulo "estimativa"; dia sem refeições completas aparece como "ingestão incompleta" | — | soma das margens |

O Foco não entra no gasto (é atividade sentada). Treino pulado ou descartado também não.

**Calibração adaptativa.** A fórmula é só o ponto de partida. Numa janela de 28 dias, com pelo
menos 14 dias marcados como completos e 4 pesagens, o app calcula um *gasto observado*
(`ingestão média − tendência do peso × ρ`, com a tendência por regressão linear das pesagens e
ρ = 7.700 kcal/kg usado só retrospectivamente, com faixa de 5.500 a 9.500 propagada para a
incerteza). O fator `k = observado / fórmula` (limitado a 0,7–1,3) é combinado com a fórmula
por um peso de confiança `w` que cresce com a quantidade e a completude dos dados; a margem
diminui conforme `w` aumenta. A tela mostra lado a lado a fórmula, o observado, o calibrado,
`w` e os dados usados, e diz o que falta para melhorar a estimativa (pesar, marcar dia completo),
sem notificação nem cobrança. O gráfico de 7 e 30 dias mostra ingestão, gasto estimado e peso
para comparação; nada disso é previsão de perda de peso.

## Corte 3: tudo pronto para montar

A ideia deste corte: **o app já traz as peças, a pessoa só monta.** Em vez de digitar alimento,
exercício ou treino do zero, você escolhe numa lista.

### O que há de novo

- **H16. Catálogo de alimentos pronto (TACO):** em Saúde → Alimentação, busque ("arroz", "feij")
  e escolha o alimento. A busca ignora acento e maiúscula, e os usados por último aparecem
  primeiro. Cada alimento vem na unidade que faz sentido (gramas, ml ou unidade, como 1 ovo ≈ 50 g),
  com medidas caseiras aproximadas (colher, concha, fatia, copo). Dá para ajustar o peso de uma
  medida ao que você costuma comer, e o ajuste fica salvo. O cálculo é sempre em gramas. Cadastrar
  alimento próprio continua possível, em "Não achei o alimento".
- **H17. Cadastro inicial com o Balanço:** depois do portão 18+, o app pergunta altura, ano de
  nascimento, peso, sexo usado na fórmula e nível de atividade, um por tela e com "Pular". No
  fim, explica o Balanço e pede o consentimento, com "Ligar o Balanço". Quem já usava o app vê um
  cartão em Hoje para completar as medidas.
- **H18. Assistente de treino:** sem plano, a aba Treino abre o assistente: vezes por semana e
  dias, divisão (A até ABCDE), grupamentos de cada treino, exercícios só desses grupos (ou
  "Sugerir") e um resumo antes de "Criar treino". Os valores padrão (3 × 10, 90 s) são só um
  ponto de partida.
- **H19. Catálogo de exercícios ampliado:** cerca de 120 exercícios, com grupo, equipamento e
  instrução curta escrita para o app. Quem atualiza recebe os novos sem duplicar.
- **H20. Execução na academia:** "Iniciar treino A", exercícios em qualquer ordem, registro da
  série depois de fazer e cronômetro de descanso com pausar, retomar, mudar o valor e "+30 s".
  O descanso real entra no gasto do treino. Exercícios que ficaram faltando podem passar para
  outro treino do mesmo ciclo, como "extra deste ciclo".
- **H21. Água pela barra de notificações (Android):** uma notificação fixa com o total do dia e
  2 botões de quantidade que registram a água sem abrir o app.
- **H22. Notificação que acompanha o dia:** perto de uma refeição (até 15 min), a mesma
  notificação mostra "Almoço às 12:30" com "Já comi" e "Mais tarde". Os avisos de horário das
  refeições vêm do Calendário (`.ics` com 3 lembretes silenciosos).
- **H23. Resumo do dia:** o painel "Hoje" mostra o que falta e o que já foi feito (água,
  refeições, remédios, treino). Durante o treino, dá para adiar a refeição ou juntá-la com a
  próxima.
- **H24. Fim do treino:** ao concluir, o app pergunta quanto de água você bebeu (soma na água do
  dia) e, se quiser, o peso com a condição ("em jejum", "depois do treino", "outro horário").
- **H25. Evolução (Perfil → Evolução):** Força (melhor carga e força estimada por fórmula),
  Peso (por condição, com média de 7 dias) e Constância. Os textos só descrevem, nunca julgam,
  e cada parte pode ser escondida.

### Por que foi feito assim

- **A TACO vai dentro do app, mas num pedaço separado.** Ela é carregada só quando a Alimentação
  abre, para a abertura do app continuar leve (o JS inicial tem limite de 300 KB, e o
  `npm run check:bundle` confere que a TACO não entrou nele). O service worker guarda esse pedaço
  na instalação, então a busca funciona em modo avião.
- **O banco só ganhou tabelas novas (versão 3).** Nenhuma tabela antiga mudou de formato, então
  a atualização não precisa converter dados e não tem como estragar o que já existia.
- **A notificação é local, do service worker.** Não existe servidor, então nada de push: o app
  mostra a notificação quando está aberto, e o service worker atualiza quando um botão dela é
  tocado. É por isso que existem os limites abaixo.
- **O consentimento do Balanço continua explícito**, mesmo no cadastro inicial, porque medidas do
  corpo são dados de saúde (LGPD). Sem "Ligar o Balanço", nada do que foi digitado é gravado.

### Fonte dos alimentos (TACO)

Os valores nutricionais vêm da **TACO – Tabela Brasileira de Composição de Alimentos, 4ª ed.,
NEPA/UNICAMP, 2011**. A licença da TACO diz: *reprodução permitida desde que citada a fonte*. Por
isso a fonte aparece na tela de Alimentação ("Fonte: TACO/NEPA-UNICAMP") e dentro do próprio
arquivo de dados. A versão digital (o JSON de onde o app gera o seu catálogo, com
`scripts/build-taco.mjs`) vem do repositório [IgorFZ/taco-br](https://github.com/IgorFZ/taco-br),
sob licença MIT. Valores "Tr" (traço) contam como 0, e alimentos sem kcal na tabela ficam de fora
(591 no catálogo). As medidas caseiras são médias aproximadas escritas para este app, não fazem
parte da TACO.

### Limites da notificação

São limites da plataforma (o app é uma PWA, sem servidor), não escolhas do app:

- **No máximo 2 botões**, e **não dá para digitar** um valor dentro da notificação. Para outra
  quantidade, toque no texto da notificação: o app abre em Água.
- **Ela pode ser dispensada** arrastando para o lado. Volta na próxima vez que o app abrir ou ao
  tocar em "Mostrar na barra de notificações" de novo.
- **Na virada do dia**, o total só muda no próximo toque num botão ou na próxima abertura do app.
  O primeiro toque do dia novo já conta no dia novo.
- **No iPhone**, a notificação de PWA não tem botões. Lá fica só o atalho na tela de início.
- **No Android**, o caminho para liberar a notificação e para mostrá-la na tela bloqueada **varia
  conforme o fabricante** (Samsung, Motorola, Xiaomi etc.). Em geral fica em Configurações → Apps
  → Rotina → Notificações, ou nas permissões do site no Chrome.
- **Avisos em hora marcada vêm do Calendário.** Com o app fechado e sem servidor, uma PWA offline
  não consegue agendar uma notificação (a API do Chrome que faria isso foi abandonada). Por isso
  os horários das refeições são exportados num `.ics`, com lembretes silenciosos, e a troca de
  água para refeição na notificação só acontece quando o app abre ou um botão é tocado (o texto
  mostra "atualizado às HH:MM").

### Roteiro de teste no aparelho (corte 3)

Faça num Android de verdade (e, onde indicado, num iPhone). Anote o modelo, a versão do sistema
e a do navegador.

1. **Cadastro inicial (instalação nova):** num aparelho sem o app, instale, confirme 18+ e
   preencha as medidas (dá para pular a atividade). Toque em **Ligar o Balanço**: Perfil →
   Balanço deve existir e mostrar a estimativa do dia sem pedir mais nada.
2. **Assistente de treino:** na aba Treino, sem plano, crie um treino (por exemplo 3×, seg/qua/sex,
   divisão AB, Peito no A e Costas no B, com "Sugerir"). Confira o resumo e toque em **Criar
   treino**. Inicie o treino do dia, registre uma série, use **+30 s** no descanso, conclua e
   some água no "Fim do treino".
3. **Busca de alimentos offline:** em modo avião, busque "arroz", escolha "Arroz, tipo 1,
   cozido", digite 100 g e confira **128 kcal**. Registre a refeição.
4. **Notificação no Android:** em Saúde → Água, toque em **Mostrar na barra de notificações** e
   aceite a permissão. Com o app fechado, toque em "+250 ml": o total da notificação deve subir,
   e ao abrir o app a Água deve mostrar o mesmo total. Toque no texto da notificação: o app deve
   abrir em Água. Arraste para dispensar e abra o app: ela volta.
5. **Tela bloqueada, com e sem "esconder detalhes":** em Perfil → Ajustes → Notificação do dia,
   deixe **Esconder detalhes na tela bloqueada** ligado (padrão) e bloqueie o celular: deve
   aparecer só "Rotina", sem quantidades (o app não sabe se a tela está bloqueada, então com a
   opção ligada a notificação esconde as quantidades também na barra). Desligue a opção e
   bloqueie de novo: agora aparece "Água hoje: … ml". Se não aparecer nada, confira nas configurações do Android se a tela bloqueada
   mostra notificações (o caminho varia conforme o fabricante).
6. **`.ics` com 3 lembretes:** em Saúde → Alimentação → Horários das refeições, cadastre o almoço
   às 12:30. Em Ajustes → Lembretes no Calendário, exporte e importe o arquivo. O evento do almoço
   deve ter **3 lembretes: 12:15, 12:25 e 12:30** (15, 5 e 0 min antes). Mude o horário, exporte
   e importe de novo: o evento é substituído, sem duplicar.
7. **Migração de quem já tinha o corte 2:** num aparelho com o corte 2 instalado e com dados
   (água, remédio, treino concluído, refeição, sessão de Foco, XP), publique o corte 3 **no mesmo
   endereço** e toque em **Atualizar**. Os dados continuam: água, remédios, histórico de treino,
   refeições antigas, Foco e o XP têm de estar iguais. Em Hoje deve aparecer o cartão
   "Complete suas medidas para ligar o Balanço" (o fluxo inteiro não aparece de novo). Repita no
   iPhone, sempre abrindo pelo ícone da Tela de Início.

### Como atualizar a instalação

O app instalado é ligado ao **endereço** de onde veio. Para quem já usa, a atualização tem de sair
**no mesmo endereço do GitHub Pages** (por exemplo `https://<usuário>.github.io/rotina-saudavel/`).
Gere o build com o subcaminho do repositório:

```bash
BASE_PATH=/rotina-saudavel/ npx vite build
```

e publique a pasta `dist` no mesmo lugar de antes. Abrindo o app com internet, aparece "Nova versão
disponível", e nada muda até tocar em **Atualizar**. Os dados ficam preservados porque o banco
(IndexedDB) pertence à **origem** (o domínio); mesma origem, mesmo banco. Publicar em outro
endereço cria, na prática, outro app, vazio.

## Lembretes com o app fechado

Um PWA não consegue tocar alarme com o app fechado. Por isso o app entrega os horários para
os apps do próprio celular:

### Calendário (.ics)

Em **Ajustes → Lembretes no Calendário → Exportar para o Calendário**, o app gera um arquivo
`.ics` com os horários de água e remédios. Abra-o no Calendário do celular (Google Agenda,
Calendário do iPhone) e importe. Cada lembrete tem um identificador fixo (UID), então
reimportar depois de mudar horários **substitui** os eventos em vez de duplicar. Quando os
horários mudam, o app avisa para exportar de novo.

### Alarme do relógio

Em **Ajustes → Alarme dos remédios**, cada horário tem um botão **Criar alarme às HH:MM**.

- **Android:** o botão abre o app Relógio com o alarme preenchido (intent `SET_ALARM`); é só
  confirmar.
- **iPhone:** o botão roda o Atalho **Rotina Criar Alarme**, que precisa ser criado uma vez:
  1. Abra o app **Atalhos** → **+** (novo atalho).
  2. Toque no nome no topo e renomeie para exatamente `Rotina Criar Alarme`.
  3. Toque no ícone de informações (ⓘ) ou em **Configurações do atalho** e ative
     **Receber entrada** do tipo **Texto** (aceita "Entrada do Atalho").
  4. Adicione a ação **Criar alarme** (categoria Relógio).
  5. No campo **Hora** da ação, toque e escolha a variável **Entrada do Atalho**
     (o app envia o texto `HH:MM`, por exemplo `08:30`).
  6. Opcional: em **Rótulo**, escreva "Remédio". Desative "Mostrar ao executar" se quiser
     que crie sem perguntar.
  7. Toque em **OK**. Na primeira vez que o app chamar o Atalho, o iPhone pede permissão:
     toque em **Permitir**.

## Backup no Google Drive

Em **Ajustes → Backup → Exportar**, defina uma senha e gere o arquivo. Ele sai cifrado
(AES-GCM, chave derivada da senha). Na folha **Compartilhar** do celular, escolha **Drive**
(ou "Salvar em Arquivos" no iPhone) para guardar. Para restaurar, use **Importar** no mesmo
lugar e escolha o arquivo no Drive/Arquivos. Sem a senha, o backup não pode ser aberto.

## Roteiro de verificação manual (aparelho real)

Itens que só um celular de verdade confirma. Faça em Android e iPhone:

1. **Instalação e modo avião:** instale (seção acima), abra uma vez, ative o modo avião,
   feche o app de vez e abra pelo ícone. Navegue pelas 5 abas, registre água, cadastre um
   alimento e registre uma refeição, faça uma sessão curta de Foco e ligue o Ciclo: tudo deve
   funcionar sem internet.
2. **Atualização:** publique uma versão nova, abra o app com internet: deve aparecer
   "Nova versão disponível"; nada muda até tocar em **Atualizar**.
3. **.ics substitui eventos:** exporte e importe o `.ics`; mude um horário de remédio, exporte
   e importe de novo. O Calendário deve ter o horário novo **sem** duplicar o antigo (UID fixo).
   Anote o comportamento de cada app de calendário testado.
4. **Android `SET_ALARM`:** toque em **Criar alarme às HH:MM**; o Relógio deve abrir com hora,
   minuto e rótulo preenchidos.
5. **Atalho do iPhone:** com o Atalho criado, toque em **Criar alarme às HH:MM**; o alarme
   deve aparecer no app Relógio no horário certo.
6. **Compartilhar → Drive:** exporte um backup, salve no Drive, apague os dados do app,
   importe o arquivo com a senha e confira os registros.

### Migração v1 → v2 num aparelho que já tem dados

Confere que quem já usa o corte 1 (água, remédios e treino) atualiza sem perder nada. Use um
aparelho (ou um perfil de navegador) só para isso, porque os passos criam dados de teste.

**Preparar o build do corte 1**

1. Publique a branch `main` (corte 1) num endereço HTTPS fixo (Cloudflare Pages/Netlify, seção
   acima). Anote o endereço: o corte 2 precisa ser publicado **no mesmo endereço** depois, senão
   é outro app, com outro banco.

**Android (Chrome)**

1. Abra o endereço no Chrome → menu ⋮ → **Instalar app**. Abra pelo ícone e confirme 18+.
2. Crie dados do corte 1: configure a água e registre 2 copos; cadastre um remédio e marque uma
   dose; crie um plano de treino e **conclua e confirme** pelo menos uma sessão (anote quantas).
3. Em **Ajustes → Backup → Exportar**, gere um backup com senha e guarde o arquivo (é o
   "backup antigo" do passo 8).
4. Publique o corte 2 no mesmo endereço. Abra o app instalado com internet: deve aparecer
   **"Nova versão disponível"**; nada muda até tocar em **Atualizar**. Toque em **Atualizar**.
5. Confira que as abas agora são **Hoje · Treino · Saúde · Foco · Perfil** e que água (Saúde →
   Água), remédios (Saúde → Remédios) e o histórico de treino continuam iguais.
6. **XP retroativo:** em **Perfil → Nível**, o total deve ser **40 XP × treinos concluídos** antes
   da atualização (água e remédios não contam). Feche e abra o app de novo: o total não pode
   mudar (o XP retroativo é lançado uma vez só).
7. Ative o modo avião e repita a navegação: tudo deve abrir.
8. **Backup antigo:** em **Ajustes → Excluir tudo**, apague os dados (o app volta ao início).
   Depois, em **Ajustes → Backup → Importar**, escolha o arquivo do passo 3 e digite a senha.
   Os registros do corte 1 devem voltar, e **Perfil → Nível** deve mostrar de novo o mesmo XP
   retroativo do passo 6 (sem dobrar). Importar o mesmo arquivo uma segunda vez também não pode
   duplicar o XP.

**iPhone (Safari)**

1. Abra o endereço no **Safari** → **Compartilhar** → **Adicionar à Tela de Início** →
   **Adicionar**. Abra **pelo ícone** (o app da Tela de Início tem armazenamento próprio,
   separado do Safari; faça todos os passos pelo ícone).
2. Repita os passos 2 e 3 do Android. Para guardar o backup, use **Salvar em Arquivos**.
3. Publique o corte 2 no mesmo endereço e abra o app pelo ícone com internet. Se o aviso de
   nova versão não aparecer logo, feche o app de vez (deslize para cima no seletor de apps) e
   abra de novo; toque em **Atualizar**.
4. Repita os passos 5 a 8 do Android. Na importação, escolha o arquivo em **Arquivos**.

Anote em cada aparelho: versão do sistema e do navegador, quantos treinos havia, o XP mostrado
antes e depois do reinício e da importação, e qualquer dado que não voltou.

## Ícones

Gerados por `scripts/generate-icons.mjs` (desenho próprio).
