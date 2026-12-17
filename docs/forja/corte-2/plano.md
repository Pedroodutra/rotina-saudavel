# Plano técnico: Rotina Saudável PWA (corte 2)

**Data:** 16/12/2026 · **Base:** `especificacao.md` (aprovada, H10–H15) · **Branch:** `forja/corte-2`

Este plano diz **como** construir o corte 2. Tem três partes: as decisões (com o porquê), o
andaime que já está no repositório e as tarefas para os especialistas. Tudo o que o
`docs/forja/rotina-pwa/plano.md` decidiu continua valendo: três camadas com a fronteira no
ESLint, ocorrências calculadas, schema Dexie como contrato, cifra de campos com
`FieldCipher`, testes ao lado do código e "forward-only" no banco. Aqui ficam só as
decisões **novas**.

---

## 1. Decisões de arquitetura

Formato: **problema → escolha → alternativas e por que perderam**.

### D1. Mesma arquitetura, cinco módulos novos no domínio

- **Problema:** os módulos novos têm muita regra numérica (half-up, tempo válido, teto de XP,
  Mifflin-St Jeor). Se essas contas ficarem nas telas, não dá para testar sem navegador.
- **Escolha:** um arquivo puro por módulo em `src/domain/`: `nutrition.ts`, `focus.ts`,
  `cycle.ts`, `consent.ts`, `xp.ts` e `energy.ts`, além de `week.ts` (semana de segunda a domingo,
  um utilitário compartilhado). Depois vêm um repositório por módulo em `src/data/repositories/`
  e uma tela por módulo em `src/ui/screens/`. A regra do corte 1 continua a mesma: o que dá para
  explicar sem falar de tela nem de banco vai para o domínio.
- **Alternativa:** *uma pasta por módulo com domínio, dados e UI juntos ("feature folders")*.
  Seria uma boa organização para um app maior, mas quebraria a convenção que já existe e a
  regra de lint por pasta. Mudar a convenção no meio do projeto custa mais do que ajuda.

### D2. Banco: `version(2)` só com as tabelas novas, e a `version(1)` não é editada

- **Problema:** quem já instalou o corte 1 tem um IndexedDB na versão 1, com dados reais.
- **Escolha:** `this.version(2).stores({...})` lista **apenas** as 12 tabelas novas. O Dexie
  mantém as da versão 1 como estão. O `.upgrade(tx => ...)` roda **só** em quem vem da versão 1
  (um banco novo já nasce na 2, e isso foi verificado com fake-indexeddb). O upgrade faz uma
  única coisa: o XP retroativo (D4).
- **Por que não editar a versão 1:** o IndexedDB compara números de versão. Se a v1 mudasse em
  silêncio, um aparelho já instalado não perceberia a mudança e ficaria com índices diferentes
  dos de um aparelho novo. É o mesmo "forward-only" das migrações SQL.
- **Cuidado:** dentro do `upgrade` só existem `tx.table(...)` e operações do IndexedDB. Não dá
  para usar WebCrypto, porque aguardar uma promise que não é do IndexedDB encerra a transação.
  Por isso o backfill não cifra nada (o XP não é dado sensível).

### D3. "Índice único parcial" no IndexedDB: campo opcional + índice `&`

- **Problema:** o plano exige `UNIQUE (reward_key) WHERE entry_type = 'award'`, um estorno por
  award e um só cronômetro de Foco aberto. O IndexedDB não tem `WHERE` em índice.
- **Escolha:** o IndexedDB **não indexa registros em que o campo do índice não existe**. Então:
  - `xpLedger.awardKey` existe só em awards (igual a `rewardKey`), com o índice `&awardKey`;
  - `xpLedger.reversesId` existe só em estornos, com o índice `&reversesId`;
  - `focusSessions.openSlot = 'open'` existe só enquanto a sessão está ativa ou pausada, com o índice `&openSlot`.
  Uma segunda tentativa dá `ConstraintError`, mesmo em duas abas ao mesmo tempo. Isso foi
  testado no andaime com fake-indexeddb.
- **Alternativas:** *conferir antes de gravar, dentro da transação*: funciona e o repositório
  vai fazer isso também (para devolver `null` em vez de erro), mas sem o índice uma falha no
  código passaria despercebida. *Uma tabela por tipo de chave*: mais tabelas para o mesmo efeito.

### D4. XP retroativo idempotente e XP do treino na mesma transação

- **Problema:** quem usa o app não pode "perder" os treinos já concluídos (spec, seção 2), e
  ninguém pode ganhar XP duas vezes.
- **Escolha:** uma função só, `backfillTrainingXp(workoutSessions, xpLedger, nowUtc)`, em
  `src/data/xp-backfill.ts`. Ela cria um award de 40 XP com
  `rewardKey = training:occ:<occurrenceKey>` para cada sessão `completed` que ainda não tem
  award. Rodar de novo não cria nada, porque ela confere a `awardKey` e o índice único garante.
  A função é usada em **dois** lugares: no `upgrade` da v2 e depois de importar um backup antigo
  sem `xpLedger` (D10).
  O XP de um treino novo é lançado em `TrainingRepository.closeOccurrence(..., 'completed')`,
  **na mesma transação** que fecha a sessão e avança a fila. Pular ou descartar não lança nada.
- **Alternativa:** *calcular o XP na hora a partir das sessões, sem ledger*. É mais simples, mas
  contraria o plano: não tem estorno auditável, e se a regra mudar (por exemplo, 40 → 50 XP) o
  passado seria reescrito. O ledger com `ruleId = xp-rules@1` congela o valor de cada lançamento.

### D5. Sem tabela `activity_events`: o lançamento aponta direto para a sessão

- **Problema:** o Apêndice B liga cada lançamento a um `activity_events`, um registro de "fatos"
  pensado para sincronização e auditoria entre aparelhos.
- **Escolha:** `xpLedger.sourceRef` guarda o id da sessão (de treino ou de foco), e
  `activityRefId` guarda o plano, que é a base do teto diário do Foco. Neste corte não há
  sincronização e o ledger já só cresce, então uma segunda tabela de eventos seria cerimônia.
- **Alternativa:** *copiar o Apêndice B por inteiro*: duplicaria cada gravação para guardar a
  mesma informação. Se houver sincronização no futuro, `activity_events` entra numa `version(N)`.

### D6. Nutrição em inteiros escalados, com snapshot no item

- **Problema:** somar e editar decimais com ponto flutuante dá `0,1 + 0,2 = 0,30000000000000004`.
  E editar um alimento no catálogo não pode mudar o diário antigo.
- **Escolha:** quantidade em milésimos (150 g = `150_000`), energia em mili-kcal e macros em mg.
  A função `scaleHalfUp(valorBase, Qbase, Q) = floor((valorBase × Q + floor(Qbase/2)) / Qbase)` é
  a única conta. Cada `MealItem` guarda o **snapshot** do alimento (nome, porção-base, unidade e
  valores) e os totais já calculados. Mudar a quantidade recalcula a partir do snapshot. A UI
  arredonda só para exibir (`toDisplayKcal`).
- **Limite numérico:** o maior produto plausível (900 kcal/100 g, ou seja `900_000` mkcal, × 5 kg, ou seja `5_000_000`) dá 4,5×10¹²,
  muito abaixo de `Number.MAX_SAFE_INTEGER` (9×10¹⁵). Não precisa de `BigInt`. O T-101 valida limites
  máximos de entrada para garantir isso.
- **Alternativa:** *decimal.js*: mais uma dependência para um problema que a aritmética inteira resolve.

### D7. Refeição com itens em tabela própria; modelo com itens embutidos

- **Problema:** onde guardar os itens de uma refeição e os de um modelo?
- **Escolha:** `mealItems` é uma tabela separada, com índice `mealRecordId`. Cada item é
  editado e removido sozinho (H10), e o balanço energético lê os itens por dia. Já o modelo
  (`MealTemplate.items[]`) guarda os itens **dentro** do próprio registro, porque um modelo é
  sempre lido e usado inteiro e quase nunca é editado item por item.
- **Alternativa:** *seguir o Apêndice B com `meal_template_items`*: seria mais uma tabela, mais
  uma transação e mais uma entrada no backup, sem nenhum ganho para um objeto que é sempre lido inteiro.
  No SQL a tabela separada é necessária. Num banco de documentos, embutir é o natural.

### D8. Foco: pausas embutidas na sessão e horário-alvo calculado

- **Problema:** pausas, tempo válido, um cronômetro por vez e a recuperação de sessão vencida.
- **Escolha:**
  - `FocusSession.pauses: { startedAtUtc, endedAtUtc? }[]` fica dentro da sessão. Pausar e
    retomar são uma única gravação atômica. A regra "no máximo uma pausa aberta" fica no domínio.
  - `validSeconds = (fim − início) − Σ pausas`, calculado só com instantes UTC. Por isso
    mudar de fuso não muda nada.
  - O horário-alvo é calculado, e não gravado: `targetEndsAt = início + alvo + pausas encerradas`.
    Pausar empurra o alvo. A recuperação (`needsExpiredConfirmation`) vale só para sessões `active`.
  - A sessão grava `localDate` e `timeZoneId` do início. Uma sessão que atravessa a meia-noite
    conta para o dia em que começou, inclusive no teto de XP.
  - Os snapshots (`activityNameSnapshot`, `targetDurationSecondsSnapshot`, `planRevisionSnapshot`)
    são gravados no início da sessão.
- **Alternativa:** *uma tabela `focusPauses` como no Apêndice B*. Pausar viraria duas tabelas
  numa transação e mais um índice parcial para "uma pausa aberta". Embutir resolve as duas coisas.

### D9. O que é cifrado no corte 2

- **Problema:** a spec pede o Ciclo e as medidas pessoais cifrados (LGPD, art. 11).
- **Escolha:** o mesmo `FieldCipher` do corte 1, com dois helpers novos em `src/data/sealed.ts`
  (`sealJson`/`openJson`), que cifram um objeto inteiro como JSON.
  - **Ciclo:** em claro ficam só `id` e `createdAtUtc`. Data, tipo, sintomas, energia e notas
    vão num único `payloadEnc`. A lista é decifrada em memória e ordenada pelo domínio. São
    poucos registros por mês, então não precisa de índice por data.
  - **Peso:** `weightGramsEnc`. A data (`localDate`, `recordedAtUtc`) fica em claro, para ordenar e montar o gráfico.
  - **Medidas e preferências do balanço:** `payloadEnc` com altura, ano de nascimento, sexo,
    nível de atividade e intensidade do treino. Só `effectiveFrom` fica em claro, para achar o perfil vigente.
  - **Consentimentos** ficam em claro (escopo, versão do texto e datas). São metadados, e o app
    precisa lê-los antes de decifrar qualquer coisa.
  - **Alimentação, Foco e XP** ficam em claro, como água e treino no corte 1. A spec não pede cifra
    para eles, e a cifra impediria os índices por dia.
- **Limite honesto (igual ao corte 1):** isso protege contra a leitura casual do armazenamento,
  e não contra quem tem o aparelho desbloqueado.

### D10. Backup: formato v1 mantido e tabelas novas opcionais na importação

- **Problema:** um backup feito no corte 1 precisa abrir depois da atualização (spec, seção 2), e as
  tabelas cifradas novas precisam sair decifradas (a chave local não sai do aparelho).
- **Escolha:**
  - `db.ts` exporta `BACKUP_V1_TABLES` (as 12 antigas), `CUT2_TABLES` (as 12 novas) e
    `USER_DATA_TABLES = [...BACKUP_V1_TABLES, ...CUT2_TABLES]`.
  - A importação **exige** as tabelas v1, **aceita a ausência** das novas (que ficam vazias) e
    continua rejeitando tabelas desconhecidas e `keys`.
  - Um mapa de "codecs" no `backup-service` decifra e recifra, por tabela, `medicationPlans`,
    `medicationLogs` (já existiam), `cycleEntries`, `weightLogs` e `energyProfiles`. A recifra
    acontece **fora** da transação, como no corte 1.
  - Se o backup não tem `xpLedger`, quer dizer que é antigo. Nesse caso o `backfillTrainingXp`
    roda **dentro** da mesma transação da importação: ou entra tudo, ou nada.
  - O envelope continua `version: 1` e o payload continua `schemaVersion: 1`, como a spec pede.
- **Testes:** os testes antigos de `backup-service.test.ts` **não são editados**. O T-109 cria
  `backup-service.cut2.test.ts` com os casos novos. Os antigos continuam passando porque montam o
  payload a partir de `USER_DATA_TABLES`.
- **Ordem importa:** as tabelas novas ficam **depois** de `restTimers`. Um teste antigo injeta a
  falha em `restTimers` "porque é a última". A falha continua acontecendo no meio da transação, e
  o rollback desfaz tudo.
- **Risco aceito:** um aparelho que ainda está no corte 1 rejeita um backup do corte 2 com
  "não é um backup válido", porque encontra tabelas que não conhece. O código antigo não pode ser
  mudado. A pessoa resolve atualizando o app (o SW avisa sozinho).
- **Alternativa:** *subir para `schemaVersion: 2`*: o corte 1 passaria a responder "versão mais
  nova, atualize o app", que é uma mensagem melhor, mas a spec fixou o formato v1. Fica registrado
  como melhoria possível.

### D11. Exclusão por módulo inclui XP e consentimento

- **Problema:** "excluir um módulo apaga também os lançamentos de XP desse módulo, na mesma
  transação" (H13), e "excluir o ciclo apaga os dados e o consentimento" (H12).
- **Escolha:** um tipo novo, `DataModule = ModuleType | 'nutrition' | 'focus' | 'cycle' | 'energy'`,
  em `domain/types.ts`. O `ModuleType` **não muda**, porque continua sendo o tipo das recorrências.
  O `DeleteService.deleteModule` passa a aceitar `DataModule`:
  `training` apaga também `xpLedger where module = 'training'`, `focus` apaga as tabelas de foco
  e o XP de foco, `cycle` apaga `cycleEntries` e os consentimentos `cycle`, e `energy` apaga
  `weightLogs`, `energyProfiles` e os consentimentos `energy`. Os módulos ligáveis voltam a
  desligado (`profile.cycleEnabled`/`energyEnabled`). `deleteEverything` já percorre
  `USER_DATA_TABLES`, então pega as tabelas novas sem mudança.
- **Excluir uma sessão** (e não o módulo inteiro) não apaga XP: lança um **estorno** (D4).

### D12. Navegação: 5 abas com hubs, e as telas não mudam

- **Problema:** com 4 telas novas seriam 9 abas. A spec e a seção 6.3 do plano pedem 5.
- **Escolha:** `tabs.ts` passa a registrar `Hoje · Treino · Saúde · Foco · Perfil`.
  - `HealthHub` (Saúde) mostra um controle segmentado **Água · Alimentação · Remédios** e
    renderiza `WaterScreen`, `NutritionScreen` e `MedicationsScreen` **sem mudar essas telas**.
  - `ProfileHub` (Perfil) mostra **Nível · Ciclo** (só se ligado) **· Balanço** (só se ligado)
    **· Ajustes**. Os módulos opcionais são ligados em Ajustes, numa seção "Módulos opcionais"
    com consentimento (T-114). O hub relê o perfil quando o `SettingsScreen` avisa
    (`onModulesChanged`) e toda vez que é aberto.
  - Os ids `today` e `training` continuam os mesmos. O `App` continua passando `onOpenTraining`
    e passa a passar `onOpenFocus` para o `TodayScreen`.
  - O controle segmentado usa botões com `aria-pressed` dentro de `role="group"`, com alvos de
    44 px. Cada tela interna mantém o próprio `<h1>`, e o e2e procura um h1 visível.
- **Risco 1: testes de `app.test.tsx`.** Conferido: **nenhum deles depende da lista antiga.** Eles
  leem `TABS` (ordem e rótulos vêm do registro) e só usam os rótulos `Hoje` e `Treino`, que
  continuam existindo. A troca da lista não exige editar `app.test.tsx`. O T-115 só **acrescenta**
  testes (hubs e segmentos).
- **Risco 2: `e2e/offline.spec.ts` tem a lista antiga escrita à mão**
  (`['Hoje', 'Água', 'Remédios', 'Treino', 'Ajustes']`) e chega na Água pela aba "Água".
  **Menor mudança proposta (T-115):** trocar a constante por
  `['Hoje', 'Treino', 'Saúde', 'Foco', 'Perfil']` e, nos passos 5 e 6, trocar o clique na aba
  "Água" por clicar em "Saúde" e depois no segmento "Água". Nada mais muda nesse teste. É a única
  edição de teste antigo prevista no corte 2.
- **Ordem:** a casca entra **por último** (T-115, depois das telas). Assim o e2e, que falha se
  aparecer "Em construção.", nunca fica vermelho no meio do caminho. As telas novas são
  componentes independentes, testados isoladamente com happy-dom, como no corte 1.
- **Alternativas:** *um roteador com telas empilhadas*: não há URL profunda para compartilhar
  (D8 do corte 1). *Abas internas com `role="tablist"`*: exigem gerenciar o foco com as setas do
  teclado. O `aria-pressed` é mais simples, e para três segmentos é igualmente claro para leitores de tela.

### D13. Gráficos em SVG próprio, sem biblioteca

- **Problema:** H15 pede um gráfico simples de 7 e 30 dias com ingestão, gasto estimado (como
  faixa) e peso.
- **Escolha:** um componente `TrendChart` em Preact que desenha `<svg>`: polilinhas, uma área
  para a faixa mínimo–máximo, dois eixos com poucos rótulos e uma `<table>` equivalente
  (visualmente oculta) para leitores de tela. São no máximo 30 pontos e 3 séries. Isso dá umas
  150 linhas e cerca de 2 KB.
- **Por que não uma biblioteca:** Chart.js custa cerca de 70 KB gzip (dobraria o bundle atual
  de 70,5 KB) e desenha em `<canvas>`, que não é acessível sem trabalho extra. uPlot é leve, mas
  também usa canvas. Recharts exige React (`preact/compat`). Com SVG, cada ponto é texto que o
  happy-dom consegue inspecionar, então o gráfico é testável sem navegador.
- **Regra de UI:** sem cores de "bom/ruim" e sem linha de meta (H15). Peso e kcal ficam em
  escalas separadas: dois gráficos pequenos, e não dois eixos Y no mesmo, o que confunde.

### D14. Energia: modelo versionado, estimativas recalculadas e perfil com histórico

- **Problema:** H15 muda a seção 4.4 do plano. Toda estimativa precisa mostrar fonte, premissas,
  margem e versão, e "uma mudança futura não pode reescrever o histórico em silêncio".
- **Escolha:**
  - `ENERGY_MODEL_VERSION = 'energy-model@1'` vai em todo `DailyEnergyEstimate` e `DailyBalance`
    (na tela e em qualquer exportação). Se um dia existir o `@2`, a função do `@1` continua no código.
  - **As estimativas não são gravadas.** O que é gravado são as **entradas**: peso com data, e o
    perfil com histórico por `effectiveFrom` (trocar o fator de atividade hoje cria um novo
    registro e não muda ontem). A estimativa é recalculada sempre com a mesma versão. Assim
    a rastreabilidade não exige uma tabela a mais.
  - REE de Mifflin-St Jeor com a idade calculada como `ano do dia − ano de nascimento` (premissa
    exibida: "idade aproximada, ±1 ano"). O gasto do dia é `REE × fator`, com faixa de ±10%.
    O treino é `(MET − 1) × kg × horas` para cada treino **concluído**, com faixa de ±25% e a
    duração de `startedAtUtc → endedAtUtc`. Uma sessão fechada sem cronômetro (início = fim)
    soma 0, e a tela diz "sem duração registrada". Foco não entra.
  - O balanço do dia é `ingestão − gasto`, como faixa:
    `[ingestão − máx(gasto), ingestão − mín(gasto)]`.
    "**Ingestão incompleta**" = **nenhuma refeição registrada no dia**. Essa é a regra objetiva
    mais simples. A tela mostra a frase sem tirar conclusão.
  - A tabela MET (`TRAINING_MET`) é pequena: musculação leve, moderada e vigorosa. O andaime
    traz valores provisórios (3,5 / 5,0 / 6,0). **O T-104 confere cada valor no 2024 Adult
    Compendium** e registra o código da atividade. A citação (`MET_SOURCE`) aparece na tela.
  - Sem dados suficientes, `estimateDay` devolve `ok: false` com a lista `missing` (peso, altura,
    ano, sexo, nível de atividade), e a tela mostra o que falta.
- **Alternativa:** *gravar uma estimativa por dia* (tabela `energyEstimates`): congelaria os números,
  mas criaria um problema novo, que é recalcular quando a pessoa corrige um peso antigo ou uma refeição de ontem.

### D15. Módulos opcionais: um flag no perfil e um consentimento separado

- **Escolha:** `ProfileRecord.cycleEnabled?` e `energyEnabled?`, que são opcionais (ausente =
  desligado). Não precisam de migração, porque o IndexedDB não exige um schema por campo.
  `CycleRepository.enable()` e `EnergyRepository.enable()` gravam o `ConsentRecord` (escopo e
  versão do texto: `CYCLE_CONSENT_VERSION` e `ENERGY_CONSENT_VERSION`) e ligam o flag, **na
  mesma transação**. Desligar só esconde a área. Apagar é a exclusão do módulo (D11). Se o
  texto mudar de versão, o módulo pede o consentimento de novo, como o 18+ no corte 1.

### D16. Percentual semanal de planos cumpridos (H13)

- **Regra (domínio, `weeklyAdherencePercent`):** para cada plano ativo na semana (segunda a domingo):
  - **Treino:** `planejados = dias permitidos do plano ativo na semana` e
    `cumpridos = min(planejados, sessões concluídas na semana)`. Descanso (dias não permitidos) não conta.
  - **Foco:** cada plano com meta semanal conta 1, e está cumprido se `Σ tempo válido ≥ meta`.
  - `% = (cumpridos + metas de foco atingidas) / (planejados + metas de foco)`. Se não há nada
    planejado, o resultado é `null` e a tela não mostra o número.
- Não há sequência, não há "perdeu" e o nível nunca cai (o ledger só cai por estorno de sessão excluída).

---

## 2. Andaime (commit `forja(andaime): estrutura do corte 2`)

```
src/
├── domain/
│   ├── types.ts            + DataModule (ModuleType não muda)
│   ├── week.ts             weekStart/weekDates/lastDays (utilitário implementado; testes em T-101)
│   ├── nutrition.ts        tipos + scaleHalfUp, itemTotals, totalsByDate, validações   (T-101)
│   ├── focus.ts            tipos + start/pause/resume/validSeconds/expired/weekly        (T-102)
│   ├── xp.ts               constantes + rewardKeys, award/reversal, teto, nível, %      (T-103)
│   ├── energy.ts           versão, fatores, MET, Mifflin, estimateDay, dailyBalance      (T-104)
│   ├── cycle.ts            sintomas, validateCycleEntry, sortCycleEntries               (T-107)
│   └── consent.ts          ConsentRecord, hasActiveConsent                              (T-107)
├── data/
│   ├── db.ts               version(2) com 12 tabelas + upgrade → backfill; BACKUP_V1_TABLES,
│   │                       CUT2_TABLES, USER_DATA_TABLES; records cifrados; flags no perfil
│   ├── xp-backfill.ts      backfillTrainingXp (no-op provisório, sem throw)              (T-105)
│   ├── sealed.ts           sealJson/openJson (implementado; testes em T-107)
│   ├── index.ts            DataLayer + nutrition, xp, focus, consent, cycle, energy
│   └── repositories/
│       ├── nutrition-repo.ts                                                            (T-101)
│       ├── xp-repo.ts                                                                   (T-105)
│       ├── focus-repo.ts                                                                (T-106)
│       ├── consent-repo.ts, cycle-repo.ts                                               (T-107)
│       └── energy-repo.ts                                                               (T-108)
└── ui/
    ├── screens/nutrition.tsx (T-110) · focus.tsx (T-111) · level.tsx, cycle.tsx (T-112)
    │          energy.tsx (T-113) · health-hub.tsx, profile-hub.tsx (T-115)
    └── components/segmented.tsx (T-115) · trend-chart.tsx (T-113)
```

**Convenções (as mesmas do corte 1)**

- Todo stub lança `new Error('não implementado')` e tem `// SCAFFOLD: substituir em T-<id>`. As
  telas mostram "Em construção." Para achar o que falta: `grep -rn "SCAFFOLD:" src`.
  **Exceção deliberada:** `backfillTrainingXp` é um no-op (`return 0`), porque ele roda no
  `upgrade` do banco. Se lançasse erro, um build intermediário quebraria a migração de quem já instalou.
- **As assinaturas e os tipos são o contrato.** Uma tarefa pode acrescentar funções e campos.
  Mudar uma assinatura existente exige atualizar quem a usa na mesma tarefa e registrar o motivo no PR.
- **O schema v2 já está pronto e não deve ser editado** pelas tarefas. Se for preciso um índice
  novo, cria-se a `version(3)` e o assunto vai para o PR.
- **Testes antigos não são editados**, só acrescentados (arquivo novo ou `describe` novo em arquivo
  novo). A única exceção prevista é a da D12 (`e2e/offline.spec.ts`, no T-115).
- As tabelas novas ainda **não** estão na casca: `tabs.ts`, `app.tsx`, `today.tsx`,
  `settings.tsx`, `backup-service.ts` e `delete-service.ts` não foram tocados no andaime.
- **Verificado no andaime:** `npm run ci -- --fast` (lint, typecheck e 678 testes antigos passando),
  `npm run build`, `npm run check:bundle` (**70,5 KB gzip**, limite 300) e
  `npm run e2e` (passa com `PLAYWRIGHT_CHROMIUM_PATH`, ver `contexto.md`). Também foi testado à parte,
  com um script descartado, que `&awardKey`/`&reversesId` ignoram registros sem o campo e que o
  `upgrade` não roda num banco novo.

---

## 3. Tarefas

A ordem é: domínio → dados → telas → integração → casca → infra. Tarefas sem dependência
entre si mexem em arquivos diferentes e podem rodar em paralelo. Os testes ficam em arquivos
**novos**, ao lado do código.

| id | título | especialista | critérios de aceite | arquivos prováveis | dependências |
|---|---|---|---|---|---|
| T-101 | Alimentação: domínio e repositório | dev-backend | H10: 100 g = 250 kcal, 150 g ⇒ 375 kcal pela fórmula half-up (e o mesmo para cada macro, incluindo casos .5 exatos); snapshot no item; editar o alimento não muda o diário; mudar a quantidade recalcula pelo snapshot; refeição (4 tipos + nome livre) com vários itens; editar/remover item sem apagar a refeição; salvar modelo e registrar com um toque (uma transação); totais por dia e por semana (`week.ts` testado aqui); metas manuais opcionais e validadas; limites máximos de entrada (D6) | `src/domain/nutrition.ts`, `src/domain/nutrition.test.ts`, `src/domain/week.test.ts`, `src/data/repositories/nutrition-repo.ts`, `src/data/repositories/nutrition-repo.test.ts` | — |
| T-102 | Foco: domínio | dev-backend | H11: plano com nome, duração-alvo, dias e meta semanal; revisão ao editar; snapshots na sessão; pausar/retomar com no máximo uma pausa aberta; `validSeconds = (fim − início) − Σ pausas`; trocar o fuso não muda a duração; `targetEndsAt` empurrado pelas pausas; vencida ⇒ precisa de confirmação (nunca encerra sozinha); as três escolhas (até o alvo, fim manual entre início e agora com erro fora disso, descartar) gravam `endConfirmationSource`; resumo semanal por plano × meta | `src/domain/focus.ts`, `src/domain/focus.test.ts` | — |
| T-103 | XP: domínio | dev-backend | H13: `training:occ:<key>`/`focus:session:<id>`; award só uma vez por `rewardKey`; estorno = −award, um por award; Foco: 1 XP por 5 min, cada sessão limitada à duração-alvo, soma do dia antes de dividir por 300 e teto de 12 XP por atividade/dia (o delta nunca é negativo); `limiar(n) = floor(100 × (n−1)^1,5)` (n=1 → 0, n=2 → 100, n=3 → 282); progresso até o próximo nível; % semanal (D16), `null` sem plano | `src/domain/xp.ts`, `src/domain/xp.test.ts` | — |
| T-104 | Energia: domínio | dev-backend | H15: Mifflin-St Jeor (±10%) para os dois sexos; fatores 1,2/1,4/1,6; `(MET−1)×kg×h` (±25%); tabela MET conferida no 2024 Adult Compendium, com código e citação; `profileAt`/`weightAt` por data; `missing` lista o que falta; faixa do balanço = ingestão − [máx, mín] do gasto; sem refeição ⇒ `incomplete_intake`; toda saída tem `energy-model@1`; nenhum texto ou valor de recomendação | `src/domain/energy.ts`, `src/domain/energy.test.ts` | — |
| T-105 | XP: dados, XP retroativo e treino premiado | dev-backend | H13 + seção 2: `XpRepository` (award, reverse, netFor, summary); `ConstraintError` em award duplicado e em estorno duplo (índices `&`); `backfillTrainingXp` dá 40 XP para cada sessão concluída e é idempotente (rodar 2× = mesmo ledger); **teste de migração**: abrir um banco criado só com o schema v1 e com sessões `completed`/`skipped` ⇒ depois da v2, só as concluídas têm award; `closeOccurrence('completed')` lança 40 XP na mesma transação e um duplo toque não duplica; pular/descartar não dá XP; `TrainingRepository.deleteSession` estorna; os testes antigos de treino continuam passando | `src/data/repositories/xp-repo.ts`, `src/data/xp-backfill.ts`, `src/data/repositories/training-repo.ts`, `src/data/repositories/xp-repo.test.ts`, `src/data/xp-migration.test.ts` | T-102, T-103 |
| T-106 | Foco: repositório | dev-backend | H11/H13: CRUD de plano, arquivar sem apagar histórico; `start` com sessão aberta ⇒ erro (e `&openSlot` como rede de segurança); pausa/retomada persistidas; recuperação de sessão vencida pelas três escolhas; concluir grava estado, fim, `validSeconds` e o XP (delta com teto diário) numa transação; excluir sessão premiada ⇒ estorno; resumo semanal | `src/data/repositories/focus-repo.ts`, `src/data/repositories/focus-repo.test.ts` | T-102, T-105 |
| T-107 | Ciclo e consentimento: domínio e dados | dev-backend | H12: lista fechada de sintomas; energia 1–5; validação; ligar grava o consentimento (data + versão) e o flag na mesma transação; desligar esconde e não apaga; **leitura crua da tabela não contém** data, sintomas nem notas; `sealJson/openJson` testados (adulterado ⇒ erro); consentimento revogado ou de versão antiga ⇒ não ativo | `src/domain/cycle.ts`, `src/domain/consent.ts`, `src/domain/cycle.test.ts`, `src/data/repositories/cycle-repo.ts`, `src/data/repositories/consent-repo.ts`, `src/data/repositories/cycle-repo.test.ts` | — |
| T-108 | Energia: repositório | dev-backend | H15: ligar/desligar com consentimento; peso e medidas cifrados (leitura crua sem os valores); perfil com histórico por `effectiveFrom` (trocar o fator hoje não muda ontem); `day()` junta a ingestão do dia (T-101), os treinos **concluídos** com duração (pulados/descartados fora) e o peso vigente; `history(7/30)` com um dia por data, peso só nos dias com registro e `modelVersion` em cada estimativa | `src/data/repositories/energy-repo.ts`, `src/data/repositories/energy-repo.test.ts` | T-101, T-104, T-107 |
| T-109 | Backup e exclusão do corte 2 | dev-backend | H14/D10: o export tem as 24 tabelas, com Ciclo, peso e medidas **decifrados** no payload e ausentes no arquivo final; importar recifra com a chave do destino; **backup antigo** (só as 12 tabelas v1) importa, as novas ficam vazias e o XP retroativo é criado na mesma transação; tabela desconhecida/`keys` continuam rejeitadas; falha injetada numa tabela nova ⇒ rollback total. D11: excluir Alimentação, Foco, Ciclo e Balanço; excluir Treino/Foco apaga o XP do módulo na mesma transação; Ciclo/Balanço apagam o consentimento e desligam o flag. **Nenhum teste antigo editado** | `src/data/backup-service.ts`, `src/data/delete-service.ts`, `src/data/backup-service.cut2.test.ts`, `src/data/delete-service.cut2.test.ts` | T-105, T-107, T-108 |
| T-110 | Tela de Alimentação | dev-frontend | H10: cadastro de alimento (nome, porção, unidade g/ml/unit, kcal e macros por porção); registrar refeição com itens e quantidade; editar quantidade e remover item; salvar e usar modelo; totais do dia e da semana como "ingestão informada"; metas manuais opcionais, sem nenhuma sugestão de valor; kcal inteiras e g com 1 casa na exibição; acessível (rótulos, erros ao lado do campo) | `src/ui/screens/nutrition.tsx`, `src/ui/screens/nutrition.css`, `src/ui/components/food-form.tsx`, `src/ui/screens/nutrition.test.tsx` | T-101 |
| T-111 | Tela de Foco | dev-frontend | H11: criar, editar e arquivar planos; iniciar, pausar, retomar e encerrar; cronômetro calculado a partir dos instantes gravados (sobrevive a recarregar); ao abrir com sessão vencida, um diálogo com as 3 opções (fim manual limitado entre o início e agora); só um cronômetro; histórico semanal por atividade × meta; excluir sessão (com confirmação) avisa que o XP é estornado; texto sem culpa | `src/ui/screens/focus.tsx`, `src/ui/screens/focus.css`, `src/ui/components/focus-recovery.tsx`, `src/ui/screens/focus.test.tsx` | T-106 |
| T-112 | Telas de Nível/XP e de Ciclo | dev-frontend | H13: nível, XP total, barra de progresso (`role="progressbar"` com valores), % semanal (oculto quando `null`), sem sequência nem "perdeu". H12: registrar início do sangramento, sintomas (checkboxes), energia 1–5 e nota; editar/remover; texto fixo "não prevê ovulação nem fase e não recomenda nada"; sem cálculo de fase | `src/ui/screens/level.tsx`, `src/ui/screens/cycle.tsx`, `src/ui/screens/level.test.tsx`, `src/ui/screens/cycle.test.tsx` | T-105, T-107 |
| T-113 | Tela de Balanço e medidas + gráfico SVG | dev-frontend | H15: peso (histórico com data), altura, ano de nascimento, sexo da fórmula, nível de atividade e intensidade do treino; o que falta para calcular; balanço como faixa com o rótulo "estimativa", "ingestão incompleta" quando for o caso; fonte (Mifflin-St Jeor e o Compendium 2024), premissas, margens (±10%/±25%) e `energy-model@1` visíveis; texto fixo sobre limites populacionais; `TrendChart` 7/30 dias (ingestão, gasto como faixa, peso) com tabela equivalente; sem cor "bom/ruim", sem previsão de peso e sem 7.700 kcal | `src/ui/screens/energy.tsx`, `src/ui/components/trend-chart.tsx`, `src/ui/screens/energy.css`, `src/ui/screens/energy.test.tsx`, `src/ui/components/trend-chart.test.tsx` | T-108 |
| T-114 | Integração: Hoje e Ajustes | dev-frontend | H14: Hoje mostra o cronômetro de Foco ativo com o atalho `onOpenFocus` (prop opcional nova), as kcal informadas no dia e o nível atual, sem mudar a linha do tempo existente. Ajustes: "Excluir dados de" ganha Alimentação, Foco, Ciclo e Balanço (confirmação já existente); seção "Módulos opcionais" para ligar Ciclo e Balanço com explicação + consentimento (`components/consent-dialog.tsx`), e desligar; avisa a casca por `onModulesChanged` (prop opcional). Os testes antigos de `today`/`settings` passam sem edição; os novos vão em `*.cut2.test.tsx` | `src/ui/screens/today.tsx`, `src/ui/screens/settings.tsx`, `src/ui/components/consent-dialog.tsx`, `src/ui/screens/today.cut2.test.tsx`, `src/ui/screens/settings.cut2.test.tsx` | T-101, T-105, T-106, T-107, T-108, T-109 |
| T-115 | Casca: 5 abas e hubs Saúde/Perfil | dev-frontend | D12: `TABS` = Hoje · Treino · Saúde · Foco · Perfil; Saúde com os segmentos Água/Alimentação/Remédios; Perfil com Nível · Ciclo (se ligado) · Balanço (se ligado) · Ajustes; `Segmented` acessível (`aria-pressed`, 44 px); Hoje → Foco e Hoje → Treino funcionam; **`app.test.tsx` passa sem edição**; testes novos em `app.cut2.test.tsx`; `e2e/offline.spec.ts` recebe a menor mudança da D12 e passa | `src/ui/tabs.ts`, `src/ui/app.tsx`, `src/ui/screens/health-hub.tsx`, `src/ui/screens/profile-hub.tsx`, `src/ui/components/segmented.tsx`, `src/ui/app.cut2.test.tsx`, `e2e/offline.spec.ts` | T-110, T-111, T-112, T-113, T-114 |
| T-116 | Jornada offline do corte 2, orçamento e README | infra | NFR: um e2e **novo** (`e2e/offline-cut2.spec.ts`) offline que cadastra um alimento e registra uma refeição, inicia/pausa/encerra um Foco, vê o XP em Perfil e liga o Ciclo, com zero requisições de rede depois da instalação; `npm run ci` completo verde; bundle ≤ 300 KB gzip (se passar de 150 KB, separar as telas de Perfil com `import()`); README com os módulos novos, o aviso de estimativa e um roteiro de verificação manual da migração v1 → v2 num aparelho que já tem dados | `e2e/offline-cut2.spec.ts`, `README.md`, `scripts/check-bundle.mjs` (se precisar), `vite.config.ts` (descrição do manifest) | T-115 |

**Notas sobre as dependências e o paralelismo**

- **Onda 1 (em paralelo):** T-101, T-102, T-103, T-104 e T-107. São arquivos diferentes, e os
  tipos compartilhados já estão no andaime.
- **Onda 2:** T-105 (precisa de T-102 e T-103), depois T-106. Em paralelo: T-108 (precisa de
  T-101, T-104 e T-107) e T-110 (precisa de T-101).
- **Onda 3:** T-109, T-111, T-112 e T-113 (cada uma mexe nos próprios arquivos).
- **Onda 4:** T-114 → T-115 → T-116.
- O T-105 é o único que mexe num repositório antigo (`training-repo.ts`). Ele só acrescenta o
  `xpLedger` à transação de `closeOccurrence` e um método novo, e os testes antigos de treino
  precisam continuar verdes.
- O T-109 é o único que mexe em `backup-service.ts`/`delete-service.ts`, e o T-114 é o único que
  mexe em `today.tsx`/`settings.tsx`. Essa exclusividade evita conflitos entre as tarefas.
- **Validação em aparelho real (o usuário faz):** instalar o build do corte 1, criar dados,
  atualizar pelo "Atualizar" e conferir que os dados continuam, que o XP retroativo apareceu e que
  um backup antigo importa. O T-116 deixa esse roteiro no README.

---

## 4. Resumo

1. Mesma arquitetura em 3 camadas: 6 módulos puros novos no domínio, cada um com repositório e tela.
2. Dexie `version(2)` só com as 12 tabelas novas. A v1 não é editada, e o `upgrade` faz o XP retroativo idempotente.
3. Os índices únicos "parciais" usam um campo opcional + `&` (`awardKey`, `reversesId`, `openSlot`), testados no andaime.
4. O ledger de XP só cresce (award/estorno). O XP do treino entra na mesma transação que fecha a sessão.
5. Backup no formato v1: as tabelas v1 são obrigatórias e as novas opcionais. Um backup antigo recebe o XP retroativo na importação. Os testes antigos não são editados.
6. Ciclo, peso e medidas são cifrados com `FieldCipher` (helpers `sealJson`/`openJson`). Os consentimentos são separados e versionados.
7. Energia `energy-model@1`: estimativas recalculadas a partir de entradas com histórico, e sempre como faixa, com fonte, premissas e versão.
8. 5 abas com hubs (Saúde e Perfil). O `app.test.tsx` não depende da lista antiga; o e2e depende e recebe uma mudança mínima.
9. Gráfico em SVG próprio, sem biblioteca (bundle em 70,5 KB de 300; acessível e testável).
10. 16 tarefas em 4 ondas: 9 de backend, 6 de frontend e 1 de infra. A casca entra por último, para o e2e nunca ficar vermelho.

---

## 5. Ajuste depois da aprovação: H15 ampliada (pedido do Pedro)

Pedro pediu que (a) o gasto do treino use **todas as variáveis** (séries, repetições, carga, descanso) e (b) o sistema **colete dados de forma dinâmica para calibrar** a estimativa. A especificação foi atualizada. Mudanças no plano:

**D-E1. Gasto do treino por segmentos, não por duração total.** Problema: `MET × duração` trata 40 min de treino igual, tenha você feito 5 séries pesadas ou 20 leves com muito celular no meio. Escolha: dividir a sessão em segmentos de *trabalho* (reps × s/rep, ou duração) e *descanso* (gaps reais entre `loggedAtUtc` das séries, limitados a 2× o descanso planejado) e aplicar MET por segmento (vigoroso se RIR ≤ 2 ou carga ≥ 80% do melhor e1RM; moderado; leve para aquecimento; 1,5 no descanso). Alternativa descartada: equações de trabalho mecânico (força × deslocamento) — exigiriam amplitude de movimento por exercício, que não temos, e a literatura não as valida para gasto total. Função pura `trainingSessionEnergy(sets, exercises, plan, weightKg, e1rmByExercise)` em `src/domain/energy.ts`. `secondsPerRep` vira campo **opcional** do exercício (sem índice novo; padrão 3).

**D-E2. Calibração adaptativa como estimador em duas camadas.** Problema: fórmulas populacionais erram para o indivíduo. Escolha: um *estimador observacional* — `gasto observado = ingestão média − inclinação do peso (regressão linear de mínimos quadrados sobre as pesagens brutas) × ρ`; a EWMA fica só para desenhar a curva, porque o atraso dela atenua a inclinação (−0,036 em vez de −0,05 kg/dia num teste de 28 dias) sobre os dias válidos de 28 dias — combinado com a fórmula por um peso `w` que cresce com a quantidade e a completude dos dados (shrinkage em direção à fórmula, como num estimador bayesiano simples), com `k` limitado a 0,7–1,3. Alternativas: filtro de Kalman (melhor, mas mais difícil de explicar e de testar; fica como evolução); usar só a fórmula (não aprende). ρ = 7.700 kcal/kg entra só retrospectivamente e com faixa 5.500–9.500 propagada para a incerteza — nunca para prever perda de peso. Módulo novo puro: `src/domain/energy-calibration.ts`.

**D-E3. "Dia completo" é dado explícito.** Silêncio não é fato (regra 5 do plano): a ingestão de um dia só entra na calibração quando a pessoa marca "dia completo". Tabela nova `nutritionDays` (`&localDate`, `complete`, `markedAtUtc`) no schema v2 — acrescentar no `version(2)` antes de qualquer tarefa usar.

**D-E4. Coleta dinâmica = função pura de "próximas perguntas".** `dataNeeds(state)` devolve uma lista ordenada de pedidos neutros (pesar, marcar dia completo, completar medidas, quantos dias faltam), exibida em Balanço e resumida em Hoje. Sem notificação nem cobrança.

**Tarefas alteradas/novas**

| id | mudança |
|---|---|
| T-101 | + `nutritionDays` no repositório: `markDayComplete(date, complete)`, `completeDays(from, to)`. |
| T-104 | + `trainingSessionEnergy` por segmentos (D-E1) com testes de trabalho, descanso real limitado, aquecimento, modos por tempo e sem horários. |
| **T-117** | **Calibração: domínio** (`src/domain/energy-calibration.ts` + testes): EWMA, regressão, dias válidos (≥ 14, ≥ 4 pesagens), `k` limitado, `w`, faixa propagada (ρ 5.500–9.500), `dataNeeds`. dev-backend. Depende de T-104. |
| T-108 | + usa `trainingSessionEnergy` (calcula e1RM do histórico), junta `nutritionDays`, expõe `calibration(today)` com o estado completo. Depende também de T-117. |
| T-110 | + botão "dia completo" na Alimentação. |
| T-113 | + painel de calibração (fórmula, observado, calibrado, confiança `w`, dados usados) e lista de `dataNeeds`; detalhamento do treino (trabalho, descanso, volume, kcal). |
| T-114 | + Hoje mostra o primeiro item de `dataNeeds`, se houver. |

**D-E5. Margem do gasto calibrado (decidido na revisão da T-113).** `calibratedRange` combina as margens relativas: `(1−w)·margem da fórmula + w·margem do observado`, com centro em `fórmula × (w·k + 1 − w)`. A margem só encolhe com `w` quando o observado é mais estreito que a fórmula. Isso ajusta a frase da H15 ("a margem diminui conforme w aumenta"), e precisa do aceite do Pedro no PR.
