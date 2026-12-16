# Plano técnico — Rotina Saudável PWA (corte 1)

**Data:** 16/12/2026 · **Base:** `especificacao.md` (aprovada) · **Branch:** `forja/rotina-pwa`

Este plano diz **como** construir o que a especificação pede. Ele vem em três partes:
decisões de arquitetura (com o porquê), o andaime que já está no repositório, e a
lista de tarefas para os especialistas.

---

## 1. Decisões de arquitetura

Cada decisão segue o formato **problema → escolha → alternativas e por que perderam**.
A regra geral foi: escolher o mais simples que atende à spec. Como o repositório
começou vazio, as "convenções existentes" são as da própria spec e do plano v2.3
(nomes de estados, regras de recorrência, snapshots), e foram mantidas.

### D1. Três camadas: domínio puro, dados, UI

- **Problema:** as regras difíceis (janela de água, fila de treino, recorrência com
  horário de verão, `.ics`, backup cifrado) precisam de muitos testes. Se ficarem
  misturadas com telas e banco, cada teste exige navegador e IndexedDB, e fica lento e frágil.
- **Escolha:** separar em três pastas, e as dependências só podem apontar para dentro:

  ```
  src/ui/  ──►  src/data/  ──►  src/domain/
     (Preact)     (Dexie)        (TypeScript puro)
  ```

  - `src/domain/`: funções puras. Recebem dados e devolvem dados. Não sabem que
    existe tela nem banco. São testadas em Node com Vitest, em milissegundos.
  - `src/data/`: repositórios que gravam e leem no IndexedDB. Usam o domínio para
    validar e calcular. Escondem da UI a cifra dos campos.
  - `src/ui/`: telas Preact. Chamam repositórios e mostram o resultado.
- **Como isso é garantido:** o ESLint (`eslint.config.js`) bloqueia `import` de
  `dexie`, `preact`, `src/data` ou `src/ui` dentro de `src/domain`, e de `preact`/`src/ui`
  dentro de `src/data`. Quem quebrar a regra recebe erro no `npm run lint` e no CI.
- **Alternativas:**
  - *Tudo em componentes (lógica dentro das telas):* é o mais rápido no começo, mas
    para testar "08:00–22:00 gera 15 horários" seria preciso renderizar uma tela.
  - *Arquitetura hexagonal completa (portas/adaptadores para tudo, injeção de dependências):*
    resolve o mesmo problema com muito mais cerimônia. Para um app de duas pessoas e
    sem servidor, três pastas e uma regra de lint bastam.
- **Por que isso importa para quem está aprendendo:** a pergunta "onde coloco este
  código?" vira uma regra simples. Se é uma regra que dá para explicar sem falar de
  tela nem de banco, vai para o domínio.

### D2. Ocorrências são calculadas, não gravadas (exceto a do treino)

- **Problema:** o plano v2.3 grava `schedule_occurrences` porque precisava reconciliar
  com notificações nativas. Aqui não existem notificações nativas.
- **Escolha:** o domínio expande o `RecurrencePlan` em ocorrências **sob demanda**
  (`expandPlan(plano, de, até)`). Só os **fatos** são gravados (copo, dose informada,
  sessão de treino) e eles apontam para uma `occurrenceKey` estável
  (plano + data local + horário nominal + fuso). Um índice único `&occurrenceKey` no
  Dexie impede registrar duas vezes o mesmo lembrete (duplo toque).
  O treino é diferente: grava-se o ponteiro da fila (`trainingQueue`), e a chave da
  única ocorrência é derivada do `advanceCount`. Por isso a chave fica igual quando a
  data é reprojetada.
- **Alternativa:** *gravar ocorrências como no v2.3.* Isso traz rotinas de
  "regenerar agenda", limpar órfãs e migrar quando o horário muda, sem nenhum ganho
  sem notificações. Perdeu por complexidade.
- **Consequência:** "sem resposta registrada" é só o que a tela mostra quando não existe
  registro. Nada é gravado automaticamente, como a spec exige.

### D3. IndexedDB via Dexie, com schema versionado em um arquivo

- **Problema:** persistir offline com transações e índices únicos.
- **Escolha:** Dexie 4. O schema fica todo em `src/data/db.ts` (`this.version(1).stores(...)`)
  e é o contrato de armazenamento. Mudanças futuras criam `version(2)` com `upgrade`
  e nunca editam uma versão já publicada (mesma regra "forward-only" do v2.3).
- **Alternativas:** *IndexedDB puro* tem API verbosa, transações difíceis e nenhum tipo.
  *idb* é mais leve, mas não tem índices compostos declarativos nem `Table.bulkPut`
  tipado. *SQLite WASM + OPFS* seria o caminho para manter o DDL do Apêndice B, mas
  deixa o bundle muito maior, o suporte a OPFS no iOS é recente e a spec já decidiu Dexie.
- **Mapeamento do Apêndice B:** foram mantidos os nomes de estados e campos (em camelCase),
  os snapshots (`nameSnapshot`, `instructionsSnapshot`, `scheduledAtSnapshot`,
  `planRevisionSnapshot`, `exerciseNameSnapshot`, `trackingModeSnapshot`) e as unidades
  inteiras (`ml`, `gramas`, `segundos`). As `CHECK`/`TRIGGER` do SQLite viram validações
  no domínio (`validate*`), chamadas pelo repositório antes de gravar.

### D4. Cifra de campos sensíveis com chave local não exportável

- **Problema:** a spec pede campos sensíveis cifrados com AES-256-GCM e chave não exportável.
- **Escolha:** `FieldCipher` (`src/data/field-cipher.ts`) gera uma `CryptoKey`
  AES-GCM com `extractable: false` e a guarda na tabela `keys`. O IndexedDB aceita
  `CryptoKey` por *structured clone*. São cifrados: nome e instrução do medicamento e
  os snapshots correspondentes nos registros. O resto (horários, ml, séries) fica em claro
  para permitir índices e consultas.
- **Limite, dito com honestidade:** isso protege contra leitura casual do armazenamento
  do navegador. Não protege contra quem já tem o aparelho desbloqueado e roda o próprio app.
- **Alternativas:** *cifrar tudo* impede índices e consultas por data, o que deixa
  totais e telas lentos. *Chave derivada de PIN a cada abertura* traz atrito diário que a
  spec não pede, e se a pessoa esquecer o PIN perde os dados.

### D5. Backup: envelope versionado no domínio, transação no serviço

- **Problema:** exportar com senha e importar sem estado parcial (H8).
- **Escolha:** a parte criptográfica fica em `src/domain/backup.ts`: PBKDF2-SHA256 com
  600.000 iterações, AES-256-GCM, e o cabeçalho (formato + versão + kdf) como **AAD**.
  Com isso, trocar a versão no arquivo faz a decifragem falhar. O módulo usa
  `crypto.subtle`, que existe igual no navegador e no Node 22. Não é UI nem banco, então
  é testável em Node, e `subtle` é injetável. O `BackupService` (dados) **primeiro**
  decifra e valida e só depois abre **uma** transação Dexie `rw` sobre todas as tabelas
  para limpar e regravar. Se der erro no meio, o Dexie faz rollback.
- **Compartilhar:** a UI chama `navigator.share({ files: [file] })` quando
  `navigator.canShare` aceita arquivos. Sem esse suporte, cai para download por `<a download>`.
- **Alternativa:** *Argon2id via WASM* foi descartado pela própria spec (peso e complexidade).

### D6. Lembretes com o app fechado: `.ics` + link de alarme

- **Problema:** um PWA sem servidor não agenda notificação com o app fechado.
- **Escolha:** `buildIcs` (domínio) gera um VEVENT por (plano, horário), com
  `UID` estável `<planId>-<HHMM>@rotina-saudavel`, `RRULE` simples e `VALARM`.
  O texto é genérico por padrão. `scheduleFingerprint` é guardado em
  `profile.lastIcsExportFingerprint`: quando muda, a UI avisa "exporte de novo".
  `buildAlarmLink` monta `intent:` (Android, `SET_ALARM`) ou `shortcuts://run-shortcut`
  (iPhone). A plataforma é detectada na UI e passada como parâmetro, porque o domínio não lê `navigator`.
- **Alternativas:** *Web Push* precisa de servidor push. *Notification Triggers* foi
  abandonado pelos navegadores. Ambos ficam fora pela restrição "sem servidor".

### D7. Tempo: date-fns + date-fns-tz, só `device_local`

- **Problema:** horário de verão, fuso IANA e totais por dia local.
- **Escolha:** fatos guardam instante UTC + `timeZoneId`. As recorrências guardam hora de
  parede. A política de horário inexistente ou repetido (v2.3, 9.3) fica numa única
  função, `localToUtc` (`src/domain/time.ts`). Neste corte só existe
  `timezone_mode = device_local`, que é o padrão do v2.3. `fixed_zone` fica para depois.
- **Alternativas:** *Temporal API*: ainda não está em todos os Safari de iPhone que
  precisamos suportar. *Luxon*: funciona, mas a spec já fixou date-fns.

### D8. UI: Preact, sem roteador, sem gerenciador de estado

- **Problema:** cinco telas e bundle abaixo de 300 KB gzip.
- **Escolha:** Preact com hooks. As abas ficam num registro (`src/ui/tabs.ts`) e são
  trocadas por `useState`. A camada de dados é criada uma vez (`createDataLayer`) e
  passada por props. Assim cada tarefa de tela só edita o próprio arquivo em `src/ui/screens/`.
  O andaime atual tem cerca de 38 KB gzip.
- **Alternativas:** *preact-router/wouter*: não há URLs profundas a compartilhar, e um
  PWA instalado não mostra a barra de endereço. *Redux/signals globais*: o estado de verdade
  está no IndexedDB, e cada tela lê o que precisa.
- **Uso do bom senso:** a tela de Água cuida de água, e assim por diante. Se uma tela
  precisar de regra nova, a regra vai para o domínio e ganha teste.

### D9. Testes

- **Domínio:** Vitest em ambiente `node`, arquivo `*.test.ts` ao lado do código.
- **Dados:** Vitest + `fake-indexeddb/auto`, com um `new RotinaDB('nome-unico')` por teste.
- **Telas:** Vitest + `happy-dom` + `@testing-library/preact`. São dependências **adicionadas
  além da lista da spec**, para que cada tarefa de tela seja testável isoladamente sem
  navegador. O arquivo começa com `// @vitest-environment happy-dom`. São só de desenvolvimento
  e não entram no bundle.
- **Jornada offline:** Playwright (T-014). Faz o build, roda `vite preview`, carrega o app
  uma vez, liga `context.setOffline(true)`, recarrega e navega pelas abas. Também verifica
  que nenhuma requisição de rede acontece depois da instalação.

### D10. PWA, CI e deploy

- `vite-plugin-pwa` em modo `generateSW` (Workbox) com precache de todo o build e
  `registerType: 'prompt'`: a nova versão espera o toque em "Atualizar" (H1).
- CI no GitHub Actions: `npm ci` → `lint` → `typecheck` → `test` → `build`
  (+ Playwright quando existir).
- Deploy: Cloudflare Pages **ou** Netlify, conectando o repositório pelo painel (build
  `npm run build`, saída `dist`). Fica documentado no README, sem nenhum segredo no repositório.
- **Observação:** o `npm audit` aponta alertas *moderate* em `glob/minimatch`, que vêm
  de `workbox-build`. São dependências só do build. `npm audit --omit=dev` dá 0. O CI não
  deve falhar por isso. Reavaliar quando o `vite-plugin-pwa` atualizar.

### D11. Versões fixadas

- `typescript ~6.0` em vez da 7.x, porque o `typescript-eslint` 8 aceita no máximo `<6.1`.
- `vite 8`, `vitest 5`, `eslint 10`, `preact 11`, `dexie 4`, `date-fns 4` + `date-fns-tz 3`.
- O `package-lock.json` está commitado, e o CI usa `npm ci`.

---

## 2. Andaime (já criado no commit `forja(andaime): estrutura inicial`)

```
.
├── package.json            scripts: dev, build, preview, test, test:watch, lint, typecheck
├── package-lock.json
├── tsconfig.json           strict + noUncheckedIndexedAccess + exactOptionalPropertyTypes
├── vite.config.ts          Preact + VitePWA (generateSW, prompt, manifest pt-BR)
├── vitest.config.ts        env node por padrão; *.test.ts / *.test.tsx
├── eslint.config.js        typescript-eslint strict + regras de fronteira entre camadas
├── index.html
├── public/icons/icon.svg   (ícone provisório — PNGs em T-014)
└── src/
    ├── main.tsx                        monta <App data={createDataLayer()} />
    ├── domain/                         ── TypeScript puro ──
    │   ├── types.ts                    LocalDate, LocalTime, RecurrenceRule, RecurrencePlan, Occurrence…
    │   ├── local-time.ts               HH:MM ↔ minutos (utilitário implementado)
    │   ├── time.ts                     utcToLocalDate (implementado), localToUtc (T-002)
    │   ├── water.ts                    janela, total diário, validações (T-001)
    │   ├── recurrence.ts               expandPlan, occurrenceKey, validateRule (T-002)
    │   ├── medication.ts               revisão, snapshot, "sem resposta registrada" (T-003)
    │   ├── today.ts                    projeção da linha do tempo de Hoje (T-003)
    │   ├── training/types.ts           tipos de treino
    │   ├── training/queue.ts           fila circular (T-004)
    │   ├── training/sets.ts            séries, sugestão, progressão, timer (T-004)
    │   ├── ics.ts                      buildIcs, scheduleFingerprint (T-005)
    │   ├── alarm.ts                    buildAlarmLink Android/iPhone (T-005)
    │   └── backup.ts                   envelope PBKDF2 + AES-GCM (T-006)
    ├── data/                           ── Dexie ──
    │   ├── db.ts                       schema v1 (contrato, implementado)
    │   ├── index.ts                    createDataLayer() (implementado)
    │   ├── field-cipher.ts             (T-007)
    │   ├── repositories/profile-repo.ts, water-repo.ts, medication-repo.ts   (T-007)
    │   ├── repositories/training-repo.ts, seed/exercises.ts                  (T-008)
    │   └── backup-service.ts, delete-service.ts                              (T-009)
    ├── ui/                             ── Preact ──
    │   ├── app.tsx                     casca com abas (T-010 completa)
    │   ├── tabs.ts                     registro de abas (implementado)
    │   ├── styles.css
    │   ├── components/update-banner.tsx                    (T-010)
    │   └── screens/onboarding, today (T-010) · water, medications (T-011)
    │               training (T-012) · settings (T-013)
    └── pwa/register-sw.ts              (T-014)
```

**Convenções do andaime**

- Todo stub de domínio ou dados lança `new Error('não implementado')` e tem o comentário
  `// SCAFFOLD: substituir em T-<id>`. Os stubs de tela mostram "Em construção."
  e têm o mesmo marcador. Para achar o que falta: `grep -rn "SCAFFOLD:" src vite.config.ts`.
- As **assinaturas e os tipos são o contrato**. Uma tarefa pode adicionar funções e
  tipos, mas mudar uma assinatura existente exige atualizar quem a usa na mesma tarefa
  e registrar o motivo no PR.
- Parâmetros ainda não usados começam com `_`, para o lint aceitar. Ao implementar,
  remova o `_`.
- Testes ficam ao lado do arquivo (`water.ts` → `water.test.ts`).
- Verificado no andaime: `npm run typecheck`, `npm run lint`, `npm test` (sem testes,
  `--passWithNoTests`) e `npm run build` (gera `dist/` com `sw.js` e precache de 7 entradas).
  Também foi testado à parte (testes descartados depois) que `fake-indexeddb` abre o
  `RotinaDB` e que `happy-dom` + Testing Library renderizam o `App`.

---

## 3. Tarefas

Ordem: o domínio puro primeiro, depois os dados, as telas e a infraestrutura.
Tarefas sem dependência entre si mexem em arquivos diferentes e podem rodar em paralelo
(por exemplo, T-001, T-004 e T-006, ou T-007 e T-008).

| id | título | especialista | critérios de aceite cobertos | arquivos prováveis | dependências |
|---|---|---|---|---|---|
| T-001 | Janela de água e total diário | dev-backend | H3: 08:00–22:00/60 → 15 horários; 22:10 não acrescentado; fórmula `floor((fim−início)/int)+1`; mínimo 15 min; não cruza meia-noite; total soma só registros; lembrete ignorado não conta; validação de quantidades/meta | `src/domain/water.ts`, `src/domain/water.test.ts` | — |
| T-002 | Recorrência, fuso e chave de ocorrência | dev-backend | H4 recorrências `daily`, `weekly_days`, `interval_days`, `once` + `daily_window` (H3); início/fim opcional; NFR Tempo (UTC + IANA, `device_local`, DST inexistente/repetido); `occurrenceKey` estável | `src/domain/recurrence.ts`, `src/domain/time.ts`, `src/domain/recurrence.test.ts`, `src/domain/time.test.ts` | T-001 |
| T-003 | Medicamentos: revisão, snapshot e projeção de Hoje | dev-backend | H4: snapshot de nome/instrução/horário/revisão; editar instrução cria revisão e não altera registros antigos; "sem resposta registrada", nunca "dose perdida"; nada gravado automaticamente; H6: linha do tempo ordenada (água, medicamentos, próximo treino) | `src/domain/medication.ts`, `src/domain/today.ts`, `src/domain/medication.test.ts`, `src/domain/today.test.ts` | T-001 |
| T-004 | Treino: fila circular, séries, progressão e timer | dev-backend | H5: só a próxima ocorrência existe; concluir/pular avança exatamente uma vez (idempotente); não registrado ⇒ continua pendente e é reprojetado para o próximo dia permitido sem avançar; validação por `tracking_mode`; sugere últimos valores; aquecimento fora do volume; dupla progressão só sugere; timer absoluto mostra 0 depois do fim | `src/domain/training/queue.ts`, `src/domain/training/sets.ts`, `src/domain/training/queue.test.ts`, `src/domain/training/sets.test.ts` | — |
| T-005 | Geração de `.ics` e link de alarme | dev-backend | H7: VEVENT com RRULE simples + VALARM para água e medicamentos; texto genérico por padrão; UID estável; `scheduleFingerprint` muda quando os horários mudam; link Android `SET_ALARM` e iPhone `shortcuts://`; saída RFC 5545 (CRLF, dobra em 75 octetos, escape) | `src/domain/ics.ts`, `src/domain/alarm.ts`, `src/domain/ics.test.ts`, `src/domain/alarm.test.ts` | T-001 |
| T-006 | Envelope de backup cifrado | dev-backend | H8: PBKDF2 600k + AES-256-GCM + AAD com versão; senha errada, arquivo adulterado (ciphertext ou cabeçalho) e versão futura ⇒ `BackupError` com o motivo certo; ida e volta preserva o payload | `src/domain/backup.ts`, `src/domain/backup.test.ts` | — |
| T-007 | Dados: cifra de campos, perfil, água e medicamentos | dev-backend | H2: grava só `adultConfirmedAt` + versão (sem nascimento); H3/H4 persistência com plano + recorrência na mesma transação; registro idempotente por `occurrenceKey`; nome/instrução cifrados no IndexedDB (verificado lendo a tabela crua); chave `extractable: false` | `src/data/field-cipher.ts`, `src/data/repositories/profile-repo.ts`, `src/data/repositories/water-repo.ts`, `src/data/repositories/medication-repo.ts`, `src/data/repositories/*.test.ts` | T-001, T-002, T-003 |
| T-008 | Dados: treino e catálogo inicial | dev-backend | H5: catálogo inicial pequeno e original (~12 exercícios, três `tracking_mode`) + exercícios próprios; plano ativo e revisão; concluir/pular + avanço da fila numa única transação; duplo toque não avança duas vezes; sessão descartada não avança; histórico para sugestão; timer persistido | `src/data/repositories/training-repo.ts`, `src/data/seed/exercises.ts`, `src/data/repositories/training-repo.test.ts` | T-004 |
| T-009 | Dados: serviço de backup e exclusão | dev-backend | H8: exporta todas as `USER_DATA_TABLES` (decifradas e recifradas com a senha); importação válida substitui tudo numa transação; erro no meio não deixa estado parcial (teste com falha injetada); senha errada não altera nada. H9: excluir por módulo e excluir tudo (inclui a chave local) | `src/data/backup-service.ts`, `src/data/delete-service.ts`, `src/data/backup-service.test.ts`, `src/data/delete-service.test.ts` | T-006, T-007 |
| T-010 | Casca, onboarding 18+, Hoje e aviso de versão | dev-frontend | H2: sem confirmar 18+ nenhuma aba aparece; H6: linha do tempo com ação rápida (registrar água, marcar dose, abrir treino); H1: componente "Nova versão disponível" que só aplica no toque; acessibilidade da barra de abas (alvos ≥ 44 px, `aria-current`, rótulos) | `src/ui/app.tsx`, `src/ui/screens/onboarding.tsx`, `src/ui/screens/today.tsx`, `src/ui/components/update-banner.tsx`, `src/ui/app.test.tsx` | T-003, T-007, T-008 |
| T-011 | Telas de Água e Medicamentos | dev-frontend | H3: configurar janela, intervalo e quantidade com indicador de "N lembretes por dia"; registro rápido configurável; meta pessoal com aviso de que necessidades variam. H4: cadastro (nome, instrução livre, recorrência, horários, início/fim); marcar `taken`/`taken_late`/`not_taken`; `not_taken` nunca sugere dobrar a dose; "sem resposta registrada" | `src/ui/screens/water.tsx`, `src/ui/screens/medications.tsx`, `src/ui/components/time-list-input.tsx`, `src/ui/screens/water.test.tsx`, `src/ui/screens/medications.test.tsx` | T-010 |
| T-012 | Tela de Treino | dev-frontend | H5: exercícios próprios; montar divisão (dias, séries, faixa de reps, descanso); próxima sessão; registrar séries com sugestão dos últimos valores e marcação de aquecimento; concluir ou pular com confirmação explícita; timer de descanso pelo `ends_at`; sugestão de progressão que a pessoa aceita ou recusa | `src/ui/screens/training.tsx`, `src/ui/components/rest-timer.tsx`, `src/ui/components/set-logger.tsx`, `src/ui/screens/training.test.tsx` | T-010 |
| T-013 | Ajustes: Calendário, alarme, backup e exclusão | dev-frontend | H7: "Exportar para o Calendário" (download/compartilhar `.ics`), aviso "exporte de novo" pelo fingerprint, opção de mostrar detalhes (padrão genérico), botão "Criar alarme" por horário de medicamento com instruções do Atalho do iPhone. H8: exportar com senha via `navigator.share` (com fallback de download), importar com mensagens por motivo de erro, lembrete periódico de backup. H9: excluir por módulo ou tudo, com confirmação | `src/ui/screens/settings.tsx`, `src/ui/components/confirm-dialog.tsx`, `src/ui/share.ts`, `src/ui/screens/settings.test.tsx` | T-005, T-009, T-010 |
| T-014 | PWA offline, atualização, CI e deploy | infra | H1: service worker registrado com `registerType: 'prompt'` ligado ao `UpdateBanner`; ícones PNG 192/512 + maskable; teste Playwright: abre uma vez, fica offline, recarrega e todas as abas funcionam, com zero requisições de rede após a instalação; orçamento de bundle < 300 KB gzip verificado no CI; workflow GitHub Actions (lint + typecheck + test + build + e2e); README com deploy no Cloudflare Pages/Netlify e instalação no Android/iPhone | `src/pwa/register-sw.ts`, `src/main.tsx`, `.github/workflows/ci.yml`, `playwright.config.ts`, `e2e/offline.spec.ts`, `README.md`, `public/icons/*` | T-010 (o e2e completo roda depois de T-011–T-013) |

**Notas sobre as dependências**

- T-001, T-004 e T-006 podem começar juntas: arquivos diferentes e nenhum tipo compartilhado
  além de `types.ts`, que já está pronto.
- T-002, T-003 e T-005 dependem só de T-001 e mexem em arquivos diferentes, então podem
  rodar em paralelo entre si.
- T-007 e T-008 mexem em repositórios diferentes. O schema (`db.ts`) já está pronto e
  **não deve ser editado** por elas. Se uma precisar mudar o schema, isso vira
  `version(2)` e precisa ser combinado no PR.
- T-011, T-012 e T-013 só editam as próprias telas e componentes. O registro de abas
  (`tabs.ts`) já está pronto.
- T-014 pode adiantar o CI (`ci.yml`) a qualquer momento. O teste e2e de jornada offline
  entra quando T-010 estiver pronta e é ampliado depois das telas.
- Validação em aparelho real (UID do `.ics` substituindo eventos, `intent:` SET_ALARM,
  Atalho do iPhone, Compartilhar → Drive) é feita pelo usuário. Cada tarefa que toca
  isso (T-005, T-013) deve deixar um roteiro de verificação manual curto no PR.

---

## 4. Resumo

1. Arquitetura em três camadas: `domain` (TS puro) ← `data` (Dexie) ← `ui` (Preact), com a fronteira garantida pelo ESLint.
2. Ocorrências calculadas sob demanda; só os fatos são gravados, com `occurrenceKey` única (sem duplo registro).
3. Treino guarda só o ponteiro da fila; a chave vem de `advanceCount`, então reprojetar a data não muda a chave.
4. Campos de medicamento cifrados com uma `CryptoKey` AES-GCM não exportável; backup com PBKDF2 600k + AES-GCM + AAD.
5. Lembretes com o app fechado via `.ics` (UID estável) e link de alarme; sem push, porque não há servidor.
6. Andaime commitado: configs, schema Dexie v1, tipos e stubs `SCAFFOLD`; typecheck/lint/test/build passam (~38 KB gzip).
7. Dependências extras justificadas: `happy-dom` + `@testing-library/preact` (testes de tela; só dev).
8. 14 tarefas: 6 de domínio, 3 de dados, 4 de telas e 1 de infra (PWA, CI, deploy, e2e offline).
9. Paralelismo inicial: T-001, T-004 e T-006; depois T-002, T-003 e T-005.
10. Os riscos de aparelho real (`.ics`, alarme, Compartilhar) ficam com roteiro manual no PR.
