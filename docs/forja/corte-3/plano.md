# Plano técnico: Rotina Saudável PWA (corte 3)

**Data:** 17/12/2026 · **Base:** `especificacao.md` (aprovada, H16–H25; o "Próximo corte (4)" fica fora) · **Branch:** `forja/corte-3`

Este plano diz **como** construir o corte 3: as decisões (com o porquê), o andaime que já está no
repositório e as tarefas para os especialistas. Tudo o que os planos anteriores decidiram continua
valendo: três camadas com a fronteira no ESLint, ocorrências calculadas, schema Dexie como contrato,
cifra de campos com `FieldCipher`, inteiros escalados na Alimentação, testes ao lado do código e
"forward-only" no banco. Aqui ficam só as decisões **novas**.

O corte 3 é quase todo "peças prontas" em cima do que existe. A dificuldade real está em três
lugares: (1) **o service worker** passa a gravar dados (H21/H22); (2) **o banco muda de versão**;
(3) **os testes antigos não podem ser editados**, e vários deles fixam detalhes da tela que este
corte mexe (D3-14).

---

## 1. Decisões de arquitetura

Formato: **problema → escolha → alternativas e por que perderam**.

### D3-1. Banco: `version(3)` só com tabelas novas, e uma decisão pendente sobre um teste antigo

- **Problema:** o corte 3 precisa de 4 tabelas novas: `foodPrefs` (recentes e peso da medida por
  alimento), `mealSchedules` (refeições com horário), `mealDayStatus` (o que aconteceu com cada
  refeição em cada dia) e `trainingCarryovers` (extras do ciclo). Mas o teste antigo
  `src/data/xp-migration.test.ts:97` fixa `expect(db.verno).toBe(2)`. **Qualquer** mudança de schema
  quebra esse teste, e a regra do corte proíbe editar testes antigos. As duas regras obrigatórias
  ("migração testada a partir da versão atual" e "não editar testes antigos") se contradizem aqui.
- **Escolha (recomendada):** `this.version(3).stores(SCHEMA_V3)`, sem `upgrade` (nada a converter:
  os campos novos das tabelas antigas são opcionais), **e a troca dessa única asserção** de `toBe(2)`
  para `toBe(3)`. É a mesma situação da D12 do corte 2 (`e2e/offline.spec.ts`): o teste verifica
  um número que, por definição, muda a cada versão do schema. A intenção do teste (abrir um banco v1
  com a `RotinaDB` chega na versão atual e roda o XP retroativo) continua coberta.
  **Precisa da aprovação do maestro/Pedro antes do T-302.** Fica registrada em `progresso.md`, em
  "Testes alterados", como no corte 2.
- **O andaime NÃO liga a v3.** `SCHEMA_V3`, os tipos dos registros e as propriedades `EntityTable`
  já estão em `db.ts`, mas `this.version(3)` só entra no T-302, depois da decisão. Assim o commit do
  andaime fica verde (1.686 testes). O schema foi verificado à parte com fake-indexeddb: v2 → v3
  mantém os dados e o índice único `&[scheduleId+localDate]` recusa um segundo estado no mesmo dia.
- **Alternativas:**
  - *Um segundo banco IndexedDB só para o corte 3*: nenhum teste antigo muda, mas "Já comi"
    (refeição + estado do dia), importar backup e "apagar tudo" deixariam de ser uma transação só.
    Perder o "tudo ou nada" do backup é pior do que mudar uma asserção.
  - *O "SchemaDiff" do Dexie 4* (declarar tabelas novas na `version(2)`, e o Dexie sobe a versão
    nativa sozinho): o `verno` vira 2,1 do mesmo jeito, o próprio Dexie avisa que é um contorno, e
    edita uma versão publicada.
  - *Guardar tudo em tabelas existentes*: preferências de alimento dentro de `foods` misturariam
    o catálogo da pessoa com o da TACO, e os outros dados não têm onde caber.
- **Se a troca não for aprovada:** o plano B é o banco separado, com as consequências acima
  (backup em duas etapas, com a recuperação documentada). Isso muda o T-302, o T-305, o T-313 e o T-318.

### D3-2. Catálogo TACO: um JSON compacto gerado, carregado por `import()` sob demanda

- **Problema:** são 597 alimentos com dezenas de campos (1,4 MB no `taco4.json`). O app precisa de 6
  nutrientes, funcionando offline e sem pesar na abertura (o bundle inicial está em 103,9 KB, com limite de 300).
- **Escolha:**
  - `scripts/build-taco.mjs <caminho/taco4.json>` gera `src/data/seed/taco.generated.json`, que vai
    para o git (o build não depende de um arquivo fora do repositório). O formato é `CatalogAsset`
    (`src/domain/food-catalog.ts`): uma linha por alimento, `[id, descrição, grupo, kcal, proteína,
    carboidrato, gordura, fibra|null, sódio|null]`, por 100 g, mais fonte, licença e versão
    (`taco4@1`). São ~45 KB crus e ~12 KB gzip.
  - Regras do gerador: **"Tr" (traço) = 0**; **sem kcal ⇒ fora** (6 alimentos, entre eles dois leites, um
    iogurte e dois sais; sobram **591**); outros campos "não analisado" ficam `null` (fibra e sódio) ou 0
    nos macros, com a lista dos alimentos afetados no teste do asset.
  - `src/data/food-catalog-loader.ts` faz `import('./seed/taco.generated.json')` uma vez e memoriza
    o resultado. O Vite transforma o JSON num **chunk próprio**, e o Workbox o precacheia (o
    `globPatterns` já inclui `js`). Funciona offline desde a instalação e não entra no orçamento,
    porque o `check-bundle.mjs` só conta os imports estáticos da entrada.
  - O catálogo **não é gravado no banco**. Só o que é da pessoa vai para `foodPrefs`.
  - Conferido no andaime: "Arroz, tipo 1, cozido" (TACO 3) = 128 kcal, 2,5 g de proteína, 28,1 g de
    carboidrato e 0,2 g de gordura (bate com o aceite). O ovo do aceite é o TACO 488,
    "Ovo, de galinha, inteiro, cozido/10minutos".
- **Alternativas:**
  - *Semear os 597 alimentos na tabela `foods`*: são ~600 gravações na primeira abertura, e o
    catálogo da TACO se misturaria com os alimentos próprios (que a pessoa edita e arquiva). Uma
    correção do asset exigiria migração.
  - *JSON em `public/` com `fetch`*: funciona com o SW, mas é uma requisição de rede explícita no
    código ("nada de rede") e precisaria de regra própria de precache. O `import()` usa o mecanismo
    de chunks que o bundle já usa.
  - *Gerar no build (plugin do Vite)*: o build passaria a depender de `/home/user/igorfz/...`.

### D3-3. Unidades e medidas caseiras: curadas por nós, e o cálculo sempre em gramas

- **Escolha:** `src/data/seed/food-measures.ts` tem `FOOD_MEASURES[tacoId]` (unidade padrão, medidas
  com o peso médio em g e a densidade para líquidos) e `GROUP_DEFAULTS[grupo TACO]` (por exemplo,
  "Leite e derivados" em ml com copo e xícara, "Cereais" em g com colher de sopa e escumadeira).
  Toda medida tem `approximate: true` e aparece como "≈ 50 g (aproximado)".
  - `Portion` é `measure × quantidade × gramas por medida`, ou `g`, ou `ml`. `portionToGramsMilli`
    converte tudo para miligramas inteiros (2 ovos × 60 g = `120_000`), e `portionNutrients` usa o
    mesmo `scaleHalfUp` do corte 2. **Uma conta só.**
  - **ml → g pela densidade** curada (padrão 1,0, marcada como aproximada). A TACO é por 100 g, mesmo para leite.
  - O peso ajustado pela pessoa ("o meu ovo tem 60 g") fica em `foodPrefs.measureGramsOverride`
    para aquele alimento. O `MealItem` grava o `portionSnapshot` (medida, quantidade e gramas por
    medida usadas): editar o ajuste depois não muda o diário, como o snapshot do D6 do corte 2.
  - `Nutrients` ganha `fiberMg?` e `sodiumMg?` **opcionais**: os alimentos próprios do corte 2 não
    têm esses valores, e os testes antigos montam `Nutrients` sem eles.
- **Alternativa:** *tirar as medidas caseiras de uma tabela pública (por exemplo, a de Pinheiro)*:
  a licença não está clara, e a spec pede valores "escritos para este app".

### D3-4. Busca de alimento: uma função pura sobre o array em memória

- **Escolha:** `normalizeForSearch` (NFD, sem diacríticos, minúsculas) é aplicada aos 591 nomes
  uma vez, no carregamento. A busca exige que todos os termos apareçam como substring
  ("feij car" acha "Feijão, carioca, cozido") e ordena por: recentes (`foodPrefs.lastUsedAtUtc`),
  depois termo no começo de uma palavra, depois ordem alfabética. Com 591 itens, um `filter` leva
  menos de 1 ms.
- **Alternativa:** *um índice de busca (MiniSearch/Fuse)*: mais uma dependência, e a busca difusa
  ainda poderia achar "feijoada" ao procurar "feijão cru", o que é ruído aqui.

### D3-5. Cadastro inicial (H17): nada é gravado antes do consentimento

- **Problema:** altura, peso e sexo são dados de saúde. A spec pede o consentimento explícito, mas
  com as medidas já coletadas.
- **Escolha:**
  - As 5 medidas ficam num rascunho em memória (`MeasuresDraft`). Só "Ligar o Balanço" grava:
    `EnergyRepository.enableWithMeasures` **cifra primeiro, fora da transação**, e depois grava
    consentimento + flag + perfil + peso numa **única** transação. Quem pula o consentimento não deixa
    nenhuma medida gravada (e a tela diz isso).
  - "Instalação nova" = `profile.setupStatus = 'pending'`, gravado pela casca **quando a pessoa
    atravessa o portão 18+ pela tela**. Quem já usa o app não tem o campo e vê o cartão em Hoje
    (`needsMeasuresCard`), que abre o mesmo fluxo e pode ser dispensado.
  - O fluxo aparece **dentro da casca, no lugar do conteúdo de Hoje, com a barra de abas visível**.
    O teste antigo `app.test.tsx` "confirmar mostra a barra de abas com Hoje selecionada" exige a
    barra logo depois do portão. Uma tela cheia, sem abas, quebraria esse teste.
- **Alternativa:** *gravar as medidas logo e o consentimento depois*: guardaria dado de saúde sem
  base legal se a pessoa desistisse no último passo.

### D3-6. Catálogo de exercícios ampliado: arquivo e método novos, e os 12 iniciais intocados

- **Problema:** testes antigos fixam `INITIAL_EXERCISES` entre 10 e 14 itens e exigem que
  `ensureCatalog` (e a tela Treino ao abrir) semeie **exatamente** esses itens
  (`training.test.tsx:142`, `training-repo.test.ts:99/105`).
- **Escolha:** `EXTENDED_EXERCISES` (cerca de 108 exercícios, total ~120) fica em
  `src/data/seed/exercises-extended.ts`, e `TrainingRepository.ensureFullCatalog()` semeia os dois
  pelo mesmo mecanismo de ids estáveis. `ensureCatalog` e `TrainingScreen` **não mudam**. Quem
  chama `ensureFullCatalog` é a **casca, ao abrir o app** (T-329): os exercícios novos entram para
  quem já tem o app, sem duplicar.
  - `ExerciseDefinition` ganha `muscleGroup?` e `equipmentKind?` (opcionais). Os 12 antigos e os
    exercícios próprios são classificados por `muscleGroupOf`/`equipmentKindOf`, que mapeiam o
    texto livre (`'pernas'` → quadríceps, `'posterior de coxa'` → posteriores…). **Nenhum registro
    gravado é reescrito**, e o `ensureCatalog` antigo continua "nunca sobrescreve".
  - Textos originais, com no máximo 200 caracteres (a mesma regra do teste antigo, aplicada aos novos).
- **Alternativa:** *aumentar `INITIAL_EXERCISES`*: quebra três testes antigos.

### D3-7. Assistente de treino: monta um `TrainingPlan` comum

- **Escolha:** `buildPlanFromWizard` (puro) devolve um plano com dias `A…E`, `allowedWeekdays` =
  dias marcados e prescrição padrão 3 × 10, 90 s (`DEFAULT_PRESCRIPTION`, exibido como "padrão,
  ajuste como quiser"). O plano é salvo com o `savePlan` que já existe, e a fila começa no A. A
  regra "a sequência só avança quando a pessoa confirma que fez" **já é** o comportamento da fila
  (sem registro, a ocorrência é reprojetada com a mesma chave). Nada muda em `queue.ts`.
  - Os atalhos Superiores e Inferiores só marcam os grupos (`UPPER_BODY`/`LOWER_BODY`). Abdômen fica à parte.
  - "Sugerir" é determinístico: os 2 primeiros por grupo, preferindo equipamentos diferentes, para
    o teste não depender de sorte.
  - Na aba Treino, sem plano, o assistente aparece **em cima**, e "Montar divisão" (manual) continua
    na tela. Os testes antigos clicam em "Montar divisão" e procuram a lista "Exercícios" (D3-14).
- **Alternativa:** *um modelo "assistente" separado do plano*: seriam dois jeitos de representar um treino.

### D3-8. Execução na academia: o cronômetro vira um estado com pausas, gravado no registro que já existe

- **Problema:** H20 pede pausar, retomar, "+30 s", reiniciar com outro valor, o padrão da sessão
  e o registro de planejado, real e acréscimos. Os testes antigos exigem que **registrar a série
  inicie o descanso do plano na hora** (`getRunningRestTimer()` igual a `{startedAtUtc, endsAtUtc}`)
  e que o timer mostre `01:30`.
- **Escolha:**
  - `RestClock` (puro, `training/rest.ts`) tem início, valor, acréscimos e pausas (como o Foco do
    corte 2). É calculado a partir dos instantes gravados, então sobrevive a recarregar.
  - Fica **no registro `restTimers` que já existe**, com campos opcionais novos.
    `startedAtUtc`/`endsAtUtc` continuam coerentes (o fim é recalculado a cada pausa ou "+30 s"),
    então `getRunningRestTimer` e os testes antigos não mudam.
  - "Quanto tempo descansar?" na 1ª série **não bloqueia**: o descanso já começa com o valor
    planejado (o teste antigo exige isso), e a pergunta aparece junto, já preenchida. Mudar o valor
    reinicia a contagem, e o valor escolhido vira `WorkoutSession.sessionRestSeconds`.
  - Ao terminar o descanso (próxima série ou concluir), `finishRest` grava `restPlannedSeconds`,
    `restActualSeconds` e `restAddedSeconds` **na série que o originou**. O aceite "+30 s ⇒ 2:00 e
    120 s" sai daqui.
  - O gasto por série (D-E1) passa a usar `restActualSeconds` quando existe. Sem ele, usa o
    intervalo entre séries de antes, e os testes antigos de energia continuam iguais.
- **Alternativa:** *uma tabela `restSessions` nova*: duplicaria o que `restTimers` já guarda.

### D3-9. Extras do ciclo: um registro por exercício passado, ligado ao ciclo pelo `advanceCount`

- **Escolha:** "ciclo" = uma volta da fila. `cycleStartAdvance = advanceCount − nextDayIndex` do
  treino de origem. `carryoverTargets` devolve só os treinos que **ainda vêm neste ciclo, depois da
  origem**: nunca o próprio treino, e o último do ciclo não tem destino. `extrasForDay` só mostra
  pendentes com `cycleStartAdvance` igual ao ciclo atual. Quando o A começa de novo, os extras somem
  da tela, e o registro continua na tabela (histórico).
  - A pergunta "Você não fez: X, Y…" aparece **depois** de confirmar a conclusão, numa região (não
    num diálogo). Os testes antigos confirmam a conclusão e esperam ver o "Treino B" na hora, e
    `findByRole('dialog')` não pode achar dois diálogos.
- **Alternativa:** *editar o plano, acrescentando o exercício ao dia de destino*: mudaria a
  revisão do plano e "vazaria" para os ciclos seguintes.

### D3-10. Backup e exclusão: tabelas do corte 3 opcionais nos dois sentidos

- **Problema:** dois testes antigos fixam o conjunto **exato** de tabelas do payload
  (`backup-service.test.ts:147` = `USER_DATA_TABLES`; `backup-service.cut2.test.ts:220` = v1 + corte 2).
- **Escolha:** `CUT3_TABLES` **não** entra em `USER_DATA_TABLES`. `ALL_DATA_TABLES` =
  `USER_DATA_TABLES + CUT3_TABLES` e é usada por "apagar tudo" e pela importação. O **export escreve
  uma tabela do corte 3 só quando ela tem registros**, e a importação aceita a ausência (ficam
  vazias), como as do corte 2. Nos dois testes antigos as tabelas novas estão vazias, então os
  conjuntos continuam exatos.
  - O envelope continua `version: 1` e `schemaVersion: 1` (D10 do corte 2).
  - Exclusão por módulo: `nutrition` passa a levar `foodPrefs`, `mealSchedules`, `mealDayStatus`
    e as recorrências `meal`. `training` leva `trainingCarryovers`. "Apagar tudo" também limpa a
    fila de eventos do SW (D3-12).
  - Fila de eventos **não** vai para o backup: o export consolida antes.
- **Alternativa:** *pôr o corte 3 em `USER_DATA_TABLES`*: quebra os dois testes antigos.

### D3-11. Service worker: `injectManifest` com `src/pwa/sw.ts`

- **Problema:** os botões da notificação só funcionam com um `notificationclick` no SW. Hoje o SW é
  gerado pelo Workbox (`generateSW`) e não dá para escrever nele.
- **Escolha:** trocar para `strategies: 'injectManifest'` com `srcDir: 'src/pwa'` e
  `filename: 'sw.ts'` (a saída continua sendo **`/sw.js`**, e o e2e procura esse caminho).
  Continuam `registerType: 'prompt'` e `injectRegister: false`, então `register-sw.ts` não muda.
  O `sw.ts` repete o que o `generateSW` fazia: `precacheAndRoute(self.__WB_MANIFEST)`,
  `cleanupOutdatedCaches()`, `NavigationRoute` para `index.html` e
  `message: SKIP_WAITING ⇒ skipWaiting()` (sem isso o "Atualizar" do H1 deixa de funcionar). Depois
  acrescenta `notificationclick`.
  - `workbox-precaching`, `workbox-routing` e `workbox-core` 7.4.1 **já estão em `node_modules`**
    (dependências do `vite-plugin-pwa`). O T-322 as declara em `devDependencies` com a mesma versão
    (`npm install --offline`). Se o cache não tiver os pacotes, a tarefa para e avisa, sem baixar nada.
  - O SW importa o **domínio puro** (`day-notification.ts`) e `event-queue.ts`: a regra que monta
    o texto é a mesma na página e no SW, e é testada com Vitest.
- **Alternativa:** *`workbox.importScripts: ['notification-sw.js']` com um JS em `public/`*: fica
  fora do TypeScript, do ESLint e dos testes, e não importa o domínio, então a montagem do texto e
  a virada do dia seriam duplicadas à mão. O `injectManifest` custa umas 20 linhas de configuração
  do Workbox que passam a ser nossas.

### D3-12. O SW não abre o banco principal: fila de eventos num IndexedDB separado

- **Problema:** o SW precisa registrar "+250 ml" sem abrir o app, e alguns dados são cifrados
  (`FieldCipher`).
- **Fato importante:** **a água não é cifrada** (`waterLogs` fica em claro desde o corte 1). O
  problema da chave existe para remédios, Ciclo e Balanço, que o SW não toca.
- **Escolha:**
  - O SW grava só `{id, tipo, quantidade ou horário, instante, fuso}` em
    `rotina-saudavel-eventos` (`EventQueueDB`, `src/data/event-queue.ts`, Dexie com uma tabela). Não
    há nada sensível nem cifrado ali.
  - Para mostrar o total novo **sem abrir o app**, o SW usa o estado que a página pôs em
    `notification.data` (`DayNotificationState`) e `applyNotificationAction`: soma a água e, na
    virada do dia (data local no fuso do estado ≠ `localDate`), recomeça do zero. O primeiro toque
    do dia já conta no dia novo. Depois mostra a notificação de novo (mesma `tag`, `silent: true`)
    e avisa as abas abertas por `postMessage`.
  - A página consolida (`EventConsolidator`) **ao abrir, ao voltar ao primeiro plano e quando o SW
    avisa**. A água vira `waterLogs` com `source: 'notification'` e `occurrenceKey = notif:<id>`
    (índice único: consolidar duas vezes não duplica, e o evento só sai da fila depois de gravado).
    "Já comi" e "Mais tarde" chamam o `MealScheduleRepository`. Depois a página regrava a
    notificação a partir do banco, que é a fonte da verdade.
- **Por que não deixar o SW escrever direto em `waterLogs`:** (a) o SW teria de carregar o schema
  inteiro e poderia disparar sozinho uma migração do banco, ou segurar uma conexão que bloqueia o
  upgrade da página; (b) "Já comi" grava refeição e itens planejados, e essa regra ficaria duplicada
  no SW; (c) menor privilégio: o SW nunca chega perto da chave nem dos dados cifrados.
- **Limite honesto:** se a pessoa toca "+250 ml" e nunca mais abre o app, a água fica só na fila
  (e na notificação). Ela entra no banco na próxima abertura, com o instante do toque.

### D3-13. Notificação do dia, lembretes de refeição e privacidade

- **Conteúdo:** `buildDayNotification` (puro). Uma refeição pendente a até 15 min ⇒ "Almoço às
  12:30" com "Já comi" / "Mais tarde" (+30 min). Caso contrário, mostra a água ("Água hoje: 1.250
  de 2.000 ml") com os dois botões de quantidade, e o corpo traz o resumo de H23 ("Faltam: …") e
  "atualizado às HH:MM". Sem som, sem vibração e sem `renotify`.
- **Quando atualiza:** ao abrir o app, depois de qualquer registro feito no app, depois da
  consolidação e quando um botão é tocado. Não há disparo por horário (a Notification Triggers API
  foi abandonada). A spec já assume isso.
- **Refeições com horário:** o "quando" fica em `recurrencePlans` com `moduleType: 'meal'` (o mesmo
  padrão de remédios e água), e o resto em `mealSchedules`. Para isso o `ModuleType` ganha `'meal'`,
  e o `DataModule` passa a ser `Exclude<ModuleType,'meal'> | …`: os horários de refeição saem junto
  com "Alimentação".
- **`.ics` com 3 lembretes:** `IcsSource.alarmsMinutesBefore?` gera um VALARM por valor no mesmo
  VEVENT (padrão `[15, 5, 0]`: almoço às 12:30 ⇒ 12:15, 12:25 e 12:30). Sem o campo, o
  comportamento antigo (um VALARM) é mantido byte a byte, e os testes antigos do `.ics` não mudam.
  Os alarmes são `ACTION:DISPLAY` (sem som). O texto segue o `showReminderDetails` que já existe.
- **Tela de bloqueio:** a Web Notifications API não sabe se o aparelho está bloqueado (não há
  `visibility: private`). Por isso "esconder detalhes na tela bloqueada" (ligado por padrão)
  significa **o texto sempre genérico**: título "Rotina", sem totais nem nome de refeição. Os botões
  continuam ("+250 ml"). Ajustes explica isso e o caminho no Android para mostrar notificações na
  tela bloqueada.
- **iPhone:** sem `actions`. `notificationSupport()` devolve `'no_actions'`, e Água mostra a
  explicação e o atalho na tela de início, sem o botão.

### D3-14. Testes antigos que fixam detalhes de tela: regras para as tarefas de UI

Foram conferidos contra o que o corte muda. Cada tarefa de UI precisa respeitar:

| Teste antigo | O que ele fixa | Consequência |
|---|---|---|
| `app.test.tsx` "confirmar mostra a barra de abas" | barra visível logo depois do 18+ | fluxo H17 dentro da casca, com abas (D3-5) |
| `app.cut2.test.tsx` `esperarSegmentosDePerfil` | segmentos **exatos** de Perfil (Nível · Ciclo · Balanço · Ajustes) | Evolução **não** é segmento novo: entra como um botão "Evolução" logo abaixo do grupo segmentado (`aria-pressed`), até o corte 4 rever a navegação |
| `app.cut2.test.tsx` "um único `<h1>` no main" | sem h1 extra | painel Hoje, cartões e regiões novas usam `h2` |
| `training.test.tsx:142` | a tela Treino semeia exatamente 12 exercícios | `ensureFullCatalog` só na casca (D3-6) |
| `training.test.tsx` "Montar divisão", lista `/exercícios/i` | botão e lista únicos | o assistente não usa esses nomes; as listas dele se chamam "Exercícios de Peito"… e só aparecem no passo 4 |
| `training.test.tsx` concluir/pular | `findByRole('dialog')` e "Treino B" logo depois de confirmar | fim do treino (H24) e extras (H20) são **regiões** depois do fechamento, não diálogos |
| `training.test.tsx` timer | descanso começa ao registrar, com o plano | pergunta do descanso não bloqueia (D3-8) |
| `nutrition.test.tsx` | seção "Cadastrar alimento" visível; `combobox /^alimento$/`; rótulo `/^quantidade$/` | busca TACO **acrescentada** na seção de refeição, com rótulos próprios ("Buscar alimento", "Quantidade de unidades"); o cadastro próprio continua visível, mais abaixo e com menos destaque ("Não achei o alimento" leva até ele) |
| `backup-service*.test.ts` | conjunto exato de tabelas no payload | D3-10 |
| `xp-migration.test.ts:97` | `verno === 2` | D3-1 (decisão pendente) |

Telas que ganham comportamento novo recebem **props opcionais** (como `onOpenFocus` no corte 2):
sem a prop, a tela fica como antes, e os testes antigos, que renderizam a tela isolada, não veem a novidade.

### D3-15. Resumo do dia, dias seguidos e Evolução: funções puras sobre os dados que já existem

- **Resumo (H23):** `buildDaySummary` junta água, refeições efetivas (com adiamentos e junções),
  remédios e treino. Não grava nada. Adiar e juntar ficam em `mealDayStatus` (um registro por
  refeição e dia, `&[scheduleId+localDate]`). "Depois do treino" guarda o id da sessão, e o horário
  passa a ser o `endedAtUtc` dela. "Juntar com a próxima" marca a refeição como `merged`, a próxima
  mostra "Jantar (com lanche)" com os itens das duas, e o `MealRecord` gravado leva
  `mergedScheduleIds` ("o registro guarda que foram juntadas").
- **Dias seguidos:** `streakOf` usa as datas com qualquer registro, fica desligado por padrão
  (`profile.streakEnabled`), mostra a sequência atual e a melhor, e não tem texto de perda.
- **Pesagem com condição (H24):** `WeightLog.condition?` fica **em claro**, ao lado da data. A
  calibração compara só pesagens da mesma condição: a regressão usa **um intercepto por condição e
  uma inclinação comum** (cada grupo é centrado na própria média antes do mínimo quadrado). As
  pesagens antigas, sem condição, formam um grupo só, então o resultado é idêntico ao de hoje e os
  testes do corte 2 não mudam. Uma condição com uma única pesagem não entra.
  A pesagem só é oferecida **com o Balanço ligado**, porque o peso é dado do Balanço e exige consentimento.
- **Evolução (H25):** e1RM de Epley (`e1rm-epley@1`, margem de ±10% e fórmula visível), média
  móvel de 7 dias por condição e treinos/água por semana. `describeStrengthChange` usa só "subiu /
  ficou igual / desceu", e um teste verifica `JUDGMENT_WORDS` em todos os textos. Sem metas, sem
  previsão e sem cores de alerta.

---

## 2. Andaime (commit `forja(andaime): estrutura inicial corte 3`)

```
scripts/build-taco.mjs                       gerador do asset (stub, sai com erro)            (T-301)
src/
├── domain/
│   ├── types.ts            ModuleType + 'meal'; DataModule = Exclude<…,'meal'> | …
│   ├── nutrition.ts        Nutrients.fiberMg?/sodiumMg?; PortionSnapshot; MealRecord.mealScheduleId?/mergedScheduleIds?
│   ├── water.ts            WaterLogSource + 'notification'
│   ├── energy.ts           WeightCondition; WeightLog.condition? (ainda rejeitado na validação) (T-315)
│   ├── ics.ts              IcsSource.alarmsMinutesBefore? (ainda ignorado)                  (T-317)
│   ├── food-catalog.ts     CatalogAsset, CatalogFood, Portion, busca, porção → gramas       (T-303)
│   ├── setup.ts            passos do cadastro, needsMeasuresCard                           (T-307)
│   ├── post-workout.ts     atalhos de água, WeighInPrompt, shouldAskWeighIn                 (T-315)
│   ├── meal-schedule.ts    MealSchedule, MealDayStatus, effectiveMeals, upcomingMeal…       (T-317)
│   ├── day-summary.ts      buildDaySummary                                                 (T-319)
│   ├── streak.ts           streakOf                                                        (T-319)
│   ├── day-notification.ts estado/conteúdo da notificação, ações, virada do dia            (T-323)
│   ├── evolution.ts        e1RM versionado, séries, constância, frase descritiva            (T-326)
│   └── training/
│       ├── types.ts        muscleGroup?/equipmentKind?; SetLog.rest*?; sessionRestSeconds?; TrainingCarryover
│       ├── muscle-groups.ts grupos, Superiores/Inferiores, equipamentos, muscleGroupOf     (T-309)
│       ├── wizard.ts       assistente → TrainingPlan                                        (T-310)
│       ├── rest.ts         RestClock (pausar, retomar, +30 s, reiniciar)                     (T-312)
│       └── session-progress.ts feitos/faltando, ciclo, destinos e extras                    (T-312)
├── data/
│   ├── db.ts               SCHEMA_V3 + tipos + EntityTable (v3 NÃO registrada: D3-1, T-302);
│   │                       perfil com setupStatus?, weighInPrompt?, streakEnabled?, dayNotification?, evolutionHidden?;
│   │                       CUT3_TABLES, ALL_DATA_TABLES
│   ├── delete-service.ts   só a chave literal do flag (tipagem; comportamento igual)
│   ├── event-queue.ts      EventQueueDB (implementado) + enqueueEvent                       (T-323)
│   ├── event-consolidator.ts fila → banco principal                                         (T-323)
│   ├── food-catalog-loader.ts import() sob demanda                                          (T-305)
│   ├── index.ts            DataLayer + foodCatalog, mealSchedule, daySummary, evolution, eventQueue, events
│   ├── seed/exercises-extended.ts  [] provisório                                            (T-309)
│   ├── seed/food-measures.ts       {} provisório                                            (T-304)
│   └── repositories/
│       ├── training-repo.ts   + ensureFullCatalog (T-309); + descanso/extras (T-313)
│       ├── energy-repo.ts     + enableWithMeasures                                          (T-307)
│       ├── food-catalog-repo.ts                                                             (T-305)
│       ├── meal-schedule-repo.ts                                                            (T-318)
│       ├── day-summary-repo.ts   summary/streak (T-319); notificationState (T-323)
│       └── evolution-repo.ts                                                                (T-326)
├── pwa/notifications.ts    permissão, show/close, ouvir o SW                                (T-324)
└── ui/
    ├── components/ setup-flow (T-308) · food-search, portion-picker (T-306) ·
    │               training-wizard, exercise-picker (T-311) · carryover-panel (T-314) ·
    │               post-workout (T-316) · meal-schedule-form (T-320) · day-summary-panel, meal-adjust (T-321)
    └── screens/evolution.tsx (T-327)
```

**Convenções (as mesmas dos cortes anteriores)**

- Todo stub lança `new Error('não implementado')` e tem `// SCAFFOLD: substituir em T-<id>`.
  Componentes mostram "Em construção.". Para achar o que falta: `grep -rn "SCAFFOLD:" src scripts`.
  **Exceções deliberadas** (não lançam, para não quebrar nada no meio do caminho):
  `EXTENDED_EXERCISES = []`, `FOOD_MEASURES = {}`/`GROUP_DEFAULTS = {}`, e a v3 não registrada (D3-1).
- **As assinaturas e os tipos são o contrato.** Uma tarefa pode acrescentar funções e campos opcionais.
  Mudar uma assinatura exige atualizar quem a usa na mesma tarefa e registrar o motivo no PR.
- **`SCHEMA_V3` é o contrato do banco.** Só o T-302 liga a v3. Se for preciso outro índice, ele
  vai na própria v3 **antes** de o T-302 ser aprovado, ou depois numa `version(4)`.
- **Testes antigos não são editados.** A única exceção proposta é a asserção da D3-1, que depende de aprovação.
- Nada novo está na casca: `app.tsx`, `today.tsx`, `tabs.ts`, `settings.tsx`, `vite.config.ts` e
  `backup-service.ts` não foram tocados no andaime. O `delete-service.ts` recebeu só a troca de tipagem.
- **Nunca `await` de WebCrypto dentro de transação Dexie** (vale para `enableWithMeasures` e
  `backup`): cifrar antes e depois abrir a transação.
- **Nada de rede:** o catálogo é um chunk precacheado, e as notificações são locais.
- **Verificado no andaime:** lint, typecheck e **1.686 testes antigos passando**
  (`npx vitest run --maxWorkers=1`), `npm run build`, `npm run check:bundle` (**104,4 KB gzip**, limite 300) e `npm run e2e` (2 passando)
  (com `PLAYWRIGHT_CHROMIUM_PATH`, ver `contexto.md`). Também foi testado à parte, com um teste
  descartado, que `SCHEMA_V3` abre sobre um banco v2 mantendo os dados, que
  `&[scheduleId+localDate]` recusa o segundo estado do mesmo dia e que `createDataLayer` cria a
  fila com o nome `<banco>-eventos`.

---

## 3. Tarefas

A ordem segue a sugerida (H16 → H17 → H19 → H18 → H20 → H24 → H23 → H21/H22 → H25), ajustada pelas
dependências: domínio e dados antes das telas, e a casca por último. Tarefas sem dependência
entre si mexem em arquivos diferentes. Os testes ficam em arquivos **novos**, ao lado do código.

| id | título | especialista | critérios de aceite | arquivos prováveis | dependências |
|---|---|---|---|---|---|
| T-301 | Asset compacto da TACO | infra | H16: script gera `taco.generated.json` a partir do `taco4.json`; **591** alimentos (sem kcal fora); Tr = 0; fonte, licença e `taco4@1` no asset; "Arroz, tipo 1, cozido" = 128 kcal / 2,5 / 28,1 / 0,2 g; rodar 2× gera o mesmo arquivo (determinístico); ≤ 15 KB gzip | `scripts/build-taco.mjs`, `src/data/seed/taco.generated.json`, `src/data/seed/taco-asset.test.ts` | — |
| T-302 | Schema v3, migração, backup e exclusão | dev-backend | D3-1: **depois da decisão**, registra `version(3).stores(SCHEMA_V3)`; teste de migração novo: banco v2 com dados (água, refeição, XP) ⇒ v3 mantém tudo e cria as 4 tabelas vazias; banco v1 ⇒ v3 com XP retroativo. D3-10: export só escreve tabela do corte 3 com registros; import aceita ausência; round-trip das 4 tabelas; falha injetada ⇒ rollback; `nutrition` apaga `foodPrefs`/`mealSchedules`/`mealDayStatus`/recorrências `meal`; `training` apaga `trainingCarryovers`; "apagar tudo" usa `ALL_DATA_TABLES` e limpa a fila de eventos | `src/data/db.ts`, `src/data/db.v3-migration.test.ts`, `src/data/backup-service.ts`, `src/data/delete-service.ts`, `src/data/backup-service.cut3.test.ts`, `src/data/delete-service.cut3.test.ts` | decisão D3-1 |
| T-303 | Catálogo de alimentos: domínio | dev-backend | H16: `decodeCatalog`; busca sem acento nem maiúscula, por pedaço ("feij" ⇒ "Feijão, carioca, cozido"), todos os termos, recentes primeiro; `portionToGramsMilli` (2 × 60 g = 120 g; ml × densidade); `portionNutrients` = `scaleHalfUp` (**aceite do ovo: 2 unidades a 60 g ⇒ 120 g e nutrientes de 120 g**); `itemTotals` escala fibra e sódio quando existem e não cria os campos quando não existem | `src/domain/food-catalog.ts`, `src/domain/food-catalog.test.ts`, `src/domain/nutrition.ts`, `src/domain/nutrition.cut3.test.ts` | — |
| T-304 | Medidas caseiras curadas | dev-backend | H16: ovo, pão francês, banana, maçã e outros contados em **unidade**; arroz, feijão e carnes em **g** com colher de sopa, concha, escumadeira, fatia e xícara; leite e sucos em **ml** com copo e xícara; padrões por grupo TACO cobrem todos os 591; todo peso > 0 e `approximate: true`; ids existem no asset | `src/data/seed/food-measures.ts`, `src/data/seed/food-measures.test.ts` | T-301 |
| T-305 | Catálogo: carregamento e preferências | dev-backend | H16: `loadFoodCatalog` por `import()` e memorizado; `catalog()` aplica medidas curadas e ajustes; `saveMeasureGrams` persiste por alimento; `addCatalogItem` grava snapshot + `portionSnapshot` e atualiza os recentes **na mesma transação**; **aceite do arroz** (100 g ⇒ 128 kcal, 2,5/28,1/0,2 g gravados) e **aceite do ovo** com o asset real | `src/data/food-catalog-loader.ts`, `src/data/repositories/food-catalog-repo.ts`, `src/data/repositories/food-catalog-repo.test.ts` | T-301, T-302, T-303, T-304 |
| T-306 | Alimentação: buscar e escolher a porção | dev-frontend | H16: busca na seção de refeição (carrega o catálogo só ao abrir Alimentação); lista com recentes primeiro; porção com unidade coerente, troca de unidade, "1 unidade ≈ 50 g (aproximado)", ajuste do peso salvo; kcal e macros na hora; "Fonte: TACO/NEPA-UNICAMP"; "Não achei o alimento" leva ao cadastro próprio (que continua visível, D3-14); `nutrition.test.tsx` passa sem edição | `src/ui/components/food-search.tsx`, `src/ui/components/portion-picker.tsx`, `src/ui/screens/nutrition.tsx`, `src/ui/screens/nutrition.css`, `src/ui/screens/nutrition.cut3.test.tsx` | T-305 |
| T-307 | Cadastro inicial: domínio e dados | dev-backend | H17: validação por passo (mesmos limites do Balanço; vazio = pulado); `needsMeasuresCard`; `enableWithMeasures` cifra fora da transação e grava consentimento + flag + perfil + peso numa transação (falha ⇒ nada gravado); depois dele, `energy.day(hoje)` devolve estimativa sem `missing` quando as 5 medidas foram dadas; leitura crua sem os valores | `src/domain/setup.ts`, `src/domain/setup.test.ts`, `src/data/repositories/energy-repo.ts`, `src/data/repositories/energy-repo.setup.test.ts` | — |
| T-308 | Cadastro inicial: componente | dev-frontend | H17: uma tela por medida, com "Pular" em cada; tela do Balanço (estimativa, origem, dados só no aparelho) e consentimento com **"Ligar o Balanço"** em destaque; aceitar ⇒ `onDone('enabled')`; recusar ⇒ nada gravado; sem `h1` extra quando dentro da casca; acessível (rótulos, erros ao lado, foco no título de cada passo) | `src/ui/components/setup-flow.tsx`, `src/ui/components/setup-flow.test.tsx`, `src/ui/screens/setup.css` | T-307 |
| T-309 | Catálogo de exercícios ampliado | dev-backend | H19: ~108 exercícios novos e originais (total ~120), cobrindo os 10 grupos e os 5 equipamentos, com nome, instrução de até 200 caracteres, grupo, equipamento, tipo de registro, incremento de carga e s/rep; ids e nomes únicos (também contra os 12); `muscleGroupOf`/`equipmentKindOf` classificam os 12 antigos; `ensureFullCatalog` idempotente, não desarquiva nem sobrescreve; `ensureCatalog` inalterado | `src/data/seed/exercises-extended.ts`, `src/data/seed/exercises-extended.test.ts`, `src/domain/training/muscle-groups.ts`, `src/domain/training/muscle-groups.test.ts`, `src/data/repositories/training-repo.ts`, `src/data/repositories/training-repo.cut3.test.ts` | — |
| T-310 | Assistente de treino: domínio | dev-backend | H18: 2–7 vezes = quantidade de dias marcados; A…ABCDE; Superiores/Inferiores expandem os grupos (abdômen à parte); `exercisesForGroups` só dos grupos escolhidos; "Sugerir" 1–2 por grupo, determinístico; padrão 3 × 10, 90 s; **aceite: 5× seg–sex, ABC, A = peito + tríceps ⇒ plano A/B/C, `allowedWeekdays` 1–5**; a fila do plano salvo começa no A | `src/domain/training/wizard.ts`, `src/domain/training/wizard.test.ts` | T-309 |
| T-311 | Assistente de treino: tela | dev-frontend | H18: sem plano, a aba Treino abre o assistente; 5 passos na ordem da spec; lista de exercícios por grupo com busca e filtro de equipamento (H19); padrões rotulados "padrão, ajuste como quiser"; resumo e "Criar treino"; o plano criado é editável como hoje; **aceite H18 ponta a ponta**; `training.test.tsx` passa sem edição (D3-14) | `src/ui/components/training-wizard.tsx`, `src/ui/components/exercise-picker.tsx`, `src/ui/screens/training.tsx`, `src/ui/components/training-wizard.test.tsx`, `src/ui/components/exercise-picker.test.tsx` | T-310 |
| T-312 | Execução: domínio | dev-backend | H20: `RestClock` (pausar/retomar sem pausa dupla, "+30 s": 1:30 ⇒ 2:00, reiniciar com outro valor, restante nunca negativo, real = fim − início − pausas); progresso por exercício em qualquer ordem (aquecimento não conta); faltantes; `cycleStartOf`; destinos só no mesmo ciclo, depois da origem (último do ciclo sem destino); extras de outro ciclo não aparecem | `src/domain/training/rest.ts`, `src/domain/training/rest.test.ts`, `src/domain/training/session-progress.ts`, `src/domain/training/session-progress.test.ts` | — |
| T-313 | Execução: dados e gasto com descanso real | dev-backend | H20: descanso persistido no `restTimers` com pausas e acréscimos (`getRunningRestTimer` continua coerente); 1ª série grava `sessionRestSeconds`; `finishRest` grava planejado/real/acréscimos na série (**aceite: +30 s ⇒ série com 120 s**); `saveCarryovers` + `extrasFor`; **aceite: A com 5, faz 3, passa 2 para o C ⇒ B normal, C com 2 extras, próximo A sem extras e registro preservado**; D-E1 usa `restActualSeconds` quando existe; testes antigos de treino e energia verdes | `src/data/repositories/training-repo.ts`, `src/data/repositories/training-repo.run.test.ts`, `src/domain/energy.ts`, `src/domain/energy.rest.test.ts` | T-302, T-309, T-312 |
| T-314 | Execução na academia: tela | dev-frontend | H20: "Iniciar treino A" lista os exercícios com o planejado; qualquer ordem; feitos marcados; série pré-preenchida (planejado ou última vez); cronômetro com pausar, retomar, mudar e reiniciar, e "+30 s"; "Quanto tempo descansar?" na 1ª série sem bloquear; extras com o selo "extra deste ciclo"; depois de concluir, a região "Você não fez: …" com os destinos e "não passar"; testes antigos de treino verdes | `src/ui/components/rest-timer.tsx`, `src/ui/components/set-logger.tsx`, `src/ui/components/carryover-panel.tsx`, `src/ui/screens/training.tsx`, `src/ui/screens/training.cut3.test.tsx` | T-311, T-313 |
| T-315 | Pesagem com condição | dev-backend | H24: `condition` aceita na validação (e no backup, pela mesma função); `addWeight(…, condition)`; calibração com intercepto por condição e inclinação comum (pesagens sem condição = um grupo, **resultado idêntico ao do corte 2**); condição com 1 pesagem não entra; `shouldAskWeighIn` (sempre, semanal com 7 dias, nunca; só com o Balanço ligado) | `src/domain/energy.ts`, `src/domain/energy-calibration.ts`, `src/domain/post-workout.ts`, `src/data/repositories/energy-repo.ts`, `src/domain/energy-calibration.condition.test.ts`, `src/domain/post-workout.test.ts` | T-307, T-313 |
| T-316 | Fim do treino: tela | dev-frontend | H24: depois de concluir, a região com água (250/500/750 ml, 1 L, campo livre) e pesagem (peso + "em jejum / depois do treino / outro horário"), cada uma com "Pular"; **aceite: 1.000 ml + 500 ⇒ 1.500 ml; 78,4 kg "depois do treino" aparece no histórico com a condição**; pesagem oculta com o Balanço desligado ou pelo ajuste | `src/ui/components/post-workout.tsx`, `src/ui/components/post-workout.test.tsx`, `src/ui/screens/training.tsx`, `src/ui/screens/training.fim.cut3.test.tsx` | T-314, T-315 |
| T-317 | Refeições com horário: domínio e `.ics` | dev-backend | H22/H23: `effectiveMeals` (adiado, depois do treino, juntado com rótulo "Jantar (com lanche)" e itens das duas); `upcomingMeal` com janela de 15 min (12:16 ⇒ almoço das 12:30; 12:14 ⇒ nada); `nextMealAfter`; `.ics` com `alarmsMinutesBefore` = 3 VALARM (**aceite: 12:15, 12:25, 12:30**), e sem o campo o arquivo antigo fica idêntico | `src/domain/meal-schedule.ts`, `src/domain/meal-schedule.test.ts`, `src/domain/ics.ts`, `src/domain/ics.cut3.test.ts` | — |
| T-318 | Refeições com horário: dados | dev-backend | H22/H23: salvar = `RecurrencePlan` (`meal`) + `MealSchedule` numa transação; arquivar; `day()`; "Já comi" grava `MealRecord` (`mealScheduleId`, itens planejados) + estado, idempotente (duplo toque = uma refeição); "Mais tarde" +30 min; "Deixar para depois" (+30/+60 ou fim do treino); **aceite: treino às 12:20, almoço 12:30, "depois" ⇒ horário = fim do treino; lanche + jantar, "Juntar" ⇒ só "Jantar (com lanche)" com os itens das duas, e o registro guarda `mergedScheduleIds`** | `src/data/repositories/meal-schedule-repo.ts`, `src/data/repositories/meal-schedule-repo.test.ts` | T-302, T-317 |
| T-319 | Resumo do dia e dias seguidos | dev-backend | H23: itens água (1.250/2.000 ml), refeições (2 de 4), remédios (1 de 2), treino (A pendente), "Almoço · depois do treino"; `pendingLine` "Faltam: 750 ml de água · jantar · treino A"; `streakOf` (atual e melhor; dia vazio não gera texto; hoje vazio não zera); repositório junta os módulos sem gravar nada | `src/domain/day-summary.ts`, `src/domain/day-summary.test.ts`, `src/domain/streak.ts`, `src/domain/streak.test.ts`, `src/data/repositories/day-summary-repo.ts`, `src/data/repositories/day-summary-repo.test.ts` | T-318 |
| T-320 | Alimentação: horários das refeições | dev-frontend | H22: cadastrar horário (tipo/nome, hora, dias, itens planejados do catálogo ou de um modelo, 3 lembretes ajustáveis, padrão 15/5/0); editar e arquivar; lista do dia com o estado de cada refeição; `nutrition*.test.tsx` antigos verdes | `src/ui/components/meal-schedule-form.tsx`, `src/ui/components/meal-schedule-form.test.tsx`, `src/ui/screens/nutrition.tsx`, `src/ui/screens/nutrition.schedule.cut3.test.tsx` | T-306, T-318 |
| T-321 | Painel Hoje e refeição durante o treino | dev-frontend | H23: `DaySummaryPanel` (pendente/feito, tocar leva à tela, contador só se ligado, `h2`); durante o treino, `MealAdjust` mostra as refeições do horário com "Deixar para depois" (fim do treino/+30/+60) e "Juntar com a próxima"; **aceite de H23 pela tela**; testes antigos de treino verdes | `src/ui/components/day-summary-panel.tsx`, `src/ui/components/day-summary-panel.test.tsx`, `src/ui/components/meal-adjust.tsx`, `src/ui/components/meal-adjust.test.tsx`, `src/ui/screens/training.tsx` | T-316, T-319 |
| T-322 | Service worker com `injectManifest` | infra | D3-11: `src/pwa/sw.ts` com precache, limpeza, fallback de navegação e `SKIP_WAITING`; saída em `/sw.js`; `registerType: 'prompt'` e "Atualizar" funcionando; devDeps do Workbox 7.4.1 sem rede; `npm run build`, `check:bundle` e **os dois e2e antigos verdes sem edição**; `notificationclick` ainda vazio | `src/pwa/sw.ts`, `vite.config.ts`, `package.json`, `package-lock.json`, `tsconfig.json` (se precisar) | — |
| T-323 | Fila de eventos e conteúdo da notificação | dev-backend | H21/H22: `buildDayNotification` (água × refeição a 15 min, "Já comi"/"Mais tarde", "atualizado às HH:MM", "Rotina" sem quantidades quando `hideDetails`, `silent`); `applyNotificationAction` (**aceite: 1.250 + 250 ⇒ 1.500**; virada do dia recomeça e conta o 1º toque no dia novo); `encode/decodeAction`; `enqueueEvent`; consolidação idempotente (2× = um registro; evento só sai depois de gravado); `notificationState` monta o estado do banco | `src/domain/day-notification.ts`, `src/domain/day-notification.test.ts`, `src/data/event-queue.ts`, `src/data/event-consolidator.ts`, `src/data/event-consolidator.test.ts`, `src/data/repositories/day-summary-repo.ts` | T-318, T-319 |
| T-324 | Ponte página ↔ service worker | infra | H21/H22: `notificationSupport` (com/sem `actions`); permissão pedida só por toque; `showDayNotification` com `tag` fixa e `silent`; no SW, botão ⇒ `enqueueEvent` + `applyNotificationAction` + mostra de novo + `postMessage`; toque no texto ⇒ foca/abre `?abrir=agua`; `listenToServiceWorker`; testes com `registration`/`clients` simulados; nenhuma requisição de rede | `src/pwa/notifications.ts`, `src/pwa/notifications.test.ts`, `src/pwa/sw.ts`, `src/pwa/sw-handlers.ts`, `src/pwa/sw-handlers.test.ts` | T-322, T-323 |
| T-325 | Água: "Mostrar na barra de notificações" | dev-frontend | H21: botão pede permissão e mostra a notificação com o total; escolha dos 2 botões (padrão +250/+500); explica os limites (2 botões, dispensar, virada do dia); iPhone: texto e atalho, sem botão; `water*.test.tsx` antigos verdes | `src/ui/screens/water.tsx`, `src/ui/screens/water.css`, `src/ui/screens/water.cut3.test.tsx` | T-324 |
| T-326 | Evolução: domínio e dados | dev-backend | H25: Epley com margem e `e1rm-epley@1`; melhor série por dia; **aceite: 40 × 10 (01/10) e 50 × 8 (26/11) ⇒ duas marcas, e1RM de cada e "sua carga no supino subiu de 40 para 50 kg em 8 semanas"**; nenhum texto contém `JUDGMENT_WORDS`; peso por condição com média móvel de 7 dias; Peso `undefined` com o Balanço desligado; constância por semana | `src/domain/evolution.ts`, `src/domain/evolution.test.ts`, `src/data/repositories/evolution-repo.ts`, `src/data/repositories/evolution-repo.test.ts` | T-313, T-315 |
| T-327 | Tela de Evolução | dev-frontend | H25: Força (escolher exercício, marcas, e1RM com fórmula, margem e versão, frase), Peso (linhas por condição + média móvel, reusa o `TrendChart`), Constância; esconder qualquer parte (gravado em `evolutionHidden`); lembrete fixo sobre a balança; sem cores de alerta; acesso por um botão "Evolução" no Perfil, fora do grupo segmentado (D3-14); `app.cut2.test.tsx` verde | `src/ui/screens/evolution.tsx`, `src/ui/screens/evolution.css`, `src/ui/screens/evolution.test.tsx`, `src/ui/screens/profile-hub.tsx`, `src/ui/screens/profile-hub.cut3.test.tsx` | T-326 |
| T-328 | Ajustes do corte 3 | dev-frontend | H24: pesagem "sempre / uma vez por semana / nunca". H23: "dias seguidos" (desligado por padrão). H22: privacidade da notificação (ligada por padrão) com a explicação da tela bloqueada (D3-13). `.ics` inclui as refeições com 3 lembretes, e a impressão digital avisa "exporte de novo". `settings*.test.tsx` antigos verdes | `src/ui/screens/settings.tsx`, `src/ui/screens/settings.css`, `src/ui/screens/settings.cut3.test.tsx` | T-315, T-318, T-319, T-324 |
| T-329 | Casca e Hoje | dev-frontend | Ao abrir: `ensureFullCatalog`, consolidar a fila, atualizar a notificação (se ligada) e ouvir o SW; ao voltar ao primeiro plano, consolidar; `?abrir=agua` ⇒ Saúde → Água; depois do portão, `setupStatus: 'pending'` ⇒ `SetupFlow` no lugar de Hoje, com abas (**aceite H17 ponta a ponta**); Hoje com o painel, o cartão de medidas e o atalho do assistente (props opcionais); `app*.test.tsx` e `today*.test.tsx` antigos verdes | `src/ui/app.tsx`, `src/ui/screens/today.tsx`, `src/ui/app.cut3.test.tsx`, `src/ui/screens/today.cut3.test.tsx` | T-308, T-311, T-321, T-325, T-327, T-328 |
| T-330 | Jornada offline do corte 3, orçamento e README | infra | e2e **novo** offline: busca "arroz" e registra 100 g (128 kcal), cria um treino pelo assistente, executa uma série com "+30 s", conclui e soma água, liga a notificação (quando o Chromium do container permitir; senão, verifica o registro do SW e o handler), sem rede depois da instalação; `npm run ci` completo verde; bundle ≤ 300 KB (o chunk da TACO **fora** do inicial); README com o corte 3, a citação da TACO, os limites da notificação e um roteiro de teste no aparelho (notificação, `.ics` com 3 lembretes, migração v2 → v3) | `e2e/offline-cut3.spec.ts`, `README.md`, `scripts/check-bundle.mjs` (se precisar) | T-329 |

**Notas sobre as dependências e o paralelismo**

- **Onda 1 (em paralelo):** T-301, T-302 (assim que a D3-1 for decidida), T-303, T-307, T-309,
  T-312, T-317 e T-322. Os arquivos são todos diferentes, e os tipos compartilhados já estão no andaime.
- **Onda 2:** T-304, T-308, T-310, T-313 (precisa de T-302, T-309 e T-312) e T-318 (precisa de T-302 e T-317).
- **Onda 3:** T-305, T-311, T-315 e T-319.
- **Onda 4:** T-306, T-314, T-323 e T-326.
- **Onda 5:** T-316, T-320, T-324 e T-327.
- **Onda 6:** T-321, T-325 e T-328. **Onda 7:** T-329. **Onda 8:** T-330.
- **Arquivos com dono em sequência** (para não haver conflito entre tarefas paralelas):
  `training.tsx`: T-311 → T-314 → T-316 → T-321. `training-repo.ts`: T-309 → T-313.
  `energy.ts`: T-313 → T-315. `energy-repo.ts`: T-307 → T-315. `nutrition.tsx`: T-306 → T-320.
  `day-summary-repo.ts`: T-319 → T-323. `sw.ts`: T-322 → T-324. `settings.tsx`: só T-328.
  `app.tsx`/`today.tsx`: só T-329. `db.ts`, `backup-service.ts` e `delete-service.ts`: só T-302.
- **Validação em aparelho real (o Pedro faz):** instalar o build do corte 2, atualizar, conferir os
  dados e os exercícios novos sem duplicata; ligar a notificação no Android e tocar "+250 ml" com o
  app fechado; importar o `.ics` e ver os 3 lembretes; conferir a tela bloqueada com e sem "esconder
  detalhes". O T-330 deixa esse roteiro no README.

---

## 4. Resumo

1. Mesma arquitetura: domínio puro novo (catálogo, assistente, cronômetro, refeições, resumo, notificação, evolução), um repositório por área e telas com props opcionais.
2. Dexie `version(3)` só com 4 tabelas novas, sem upgrade. **Pendente:** aprovar a troca de `verno toBe(2)` → `toBe(3)` num teste antigo (D3-1); o andaime deixa a v3 pronta e não registrada.
3. TACO: script gera um JSON compacto (591 alimentos, Tr = 0, sem kcal fora), carregado por `import()` num chunk precacheado; fora do bundle inicial.
4. Medidas caseiras curadas e aproximadas; cálculo sempre em gramas com o `scaleHalfUp` do corte 2; ajuste por alimento em `foodPrefs`.
5. Catálogo de exercícios ampliado num arquivo novo com `ensureFullCatalog`, chamado pela casca; os 12 iniciais e os testes antigos ficam intactos.
6. Cronômetro com pausas no registro `restTimers` que já existe; o descanso real vai para a série e para o gasto (D-E1). Extras ligados ao ciclo pelo `advanceCount`.
7. SW em `injectManifest` (`src/pwa/sw.ts`) que importa o domínio. O SW só grava numa fila separada e não cifrada (`{ml, instante}`), e a página consolida de forma idempotente.
8. Notificação silenciosa: água ou refeição a 15 min. Os avisos de horário vêm do `.ics` com 3 VALARM (15/5/0). "Esconder detalhes" deixa o texto sempre genérico (a web não sabe se a tela está bloqueada).
9. Backup no formato v1: tabelas do corte 3 só quando não vazias. Pesagem com condição (intercepto por condição) e Evolução só descritiva, com fórmula versionada.
10. 30 tarefas em 8 ondas (15 de backend, 11 de frontend, 4 de infra). A casca e o e2e ficam por último.
