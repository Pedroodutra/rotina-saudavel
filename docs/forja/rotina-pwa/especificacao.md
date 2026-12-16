# Especificação — Rotina Saudável PWA (corte 1)

**Data:** 16/12/2026 · **Base:** Plano_Rotina_Saudavel_v2_3.md · **Status:** aguardando aprovação (Portão 1)

## 1. Problema e objetivo
Pedro (Android) e a irmã (iPhone) querem lembrar, registrar com pouco atrito e ver consistência de água, medicamentos e treino, com o app funcionando **100% offline**, sem servidor, sem conta e sem pagar loja de apps.

## 2. Decisões que mudam o plano v2.3 (e por quê)
| Plano v2.3 | Este corte | Motivo |
|---|---|---|
| React Native + Expo | **PWA** (Vite + TypeScript + Preact) | Instala nos dois celulares sem loja nem conta Apple paga; a instalação nativa sem pagar expira a cada 7 dias no iPhone. |
| SQLite + SQLCipher | **IndexedDB (Dexie)** + campos sensíveis cifrados com **WebCrypto AES-256-GCM**, chave não exportável | SQLCipher não existe no navegador; WebCrypto é nativo e auditado. |
| expo-notifications | **Arquivo .ics** para o Calendário + **botão de alarme** (Android: intent SET_ALARM; iPhone: Atalho "Criar alarme") + aviso dentro do app quando aberto | Sem servidor, PWA não agenda notificação com o app fechado em nenhuma das plataformas. |
| Backup Argon2id ou PBKDF2 | **PBKDF2-HMAC-SHA256, 600.000 iterações + AES-256-GCM** (o fallback já aprovado no plano) | WebCrypto tem PBKDF2 nativo; Argon2 exigiria WASM extra. |
| Orçamento de 50 notificações | Não se aplica | O limite é do sistema de notificação nativo; o Calendário não tem esse limite prático. |

Regras de produto do plano (seções 1.3, 1.4, 3) continuam valendo: sem cálculo de dose, sem meta clínica de água, sem punição, "não registrado" em vez de "perdido".

## 3. Quem usa
Adultos (18+), cada um no próprio celular, dados separados, português do Brasil, sistema métrico, 24 h.

## 4. Histórias de usuário e critérios de aceite

### H1 — Instalar e abrir offline
- **Dado** que abri o link HTTPS uma vez e instalei na tela inicial, **quando** abro o app em modo avião, **então** todas as telas e registros funcionam.
- **Dado** uma nova versão publicada, **quando** abro o app com internet, **então** ele avisa "nova versão disponível" e só atualiza quando eu tocar.

### H2 — Onboarding 18+
- **Dado** a primeira abertura, **quando** não confirmo ter 18 anos ou mais, **então** nenhuma aba é exibida.
- **Dado** que confirmo, **então** o app grava só `adult_confirmed_at` e a versão do texto (sem data de nascimento).

### H3 — Água
- Configuro início, fim (inclusivos, sem cruzar meia-noite), intervalo (mínimo 15 min) e quantidade por lembrete.
- **Dado** 08:00–22:00 a cada 60 min, **então** são gerados 15 horários (08:00 … 22:00). Fórmula: `floor((fim − início) / intervalo) + 1`.
- **Dado** 08:00–22:10 a cada 60 min, **então** 22:10 **não** é acrescentado.
- Registro rápido com valores configuráveis; total diário soma só registros feitos; meta pessoal opcional com aviso de que necessidades variam.
- Lembrete ignorado não conta como consumo nem como falha.

### H4 — Medicamentos e suplementos
- Cadastro: nome, instrução em texto livre (não interpretada), recorrência (`daily`, `weekly_days`, `interval_days`, `once`), horários, início/fim opcional.
- **Dado** uma ocorrência, **quando** marco `taken`, `taken_late` ou `not_taken`, **então** grava um registro com snapshot de nome, instrução, horário planejado e revisão do plano.
- **Dado** que não respondi, **então** a tela mostra "sem resposta registrada", nunca "dose perdida", e nada é gravado automaticamente.
- **Dado** que edito a instrução, **então** cria-se nova revisão e registros antigos mantêm o texto antigo.
- Marcar `not_taken` nunca sugere dobrar a próxima dose.

### H5 — Treino
- Catálogo inicial pequeno e original + exercícios próprios; `tracking_mode`: `weight_reps`, `bodyweight_reps`, `duration_seconds`.
- Divisões livres (AB, ABC…) em fila circular; cada dia tem exercícios, séries, faixa de reps, descanso.
- **Dado** treino A pendente, **então** só A existe como próxima ocorrência; B e C não aparecem como compromissos.
- **Quando** concluo ou pulo A (confirmação explícita), **então** o ponteiro avança exatamente uma vez para B.
- **Dado** que não registrei A no dia, **então** A continua "pendente" e é reprojetado para o próximo dia permitido, sem avançar.
- Registro de séries sugere os últimos valores; aquecimento não conta no volume.
- Timer de descanso guarda `started_at`/`ends_at` absolutos; ao voltar depois do fim mostra 00:00, sem tempo extra.
- Dupla progressão só sugere aumento; nunca aumenta carga sozinha.

### H6 — Hoje
- Linha do tempo do dia com ocorrências de água, medicamentos e o próximo treino, e ação rápida de registro em cada uma.

### H7 — Lembretes com o app fechado
- **Quando** toco "Exportar para o Calendário", **então** o app gera um `.ics` com eventos recorrentes (RRULE simples) e alerta (VALARM) para água e medicamentos, com texto genérico ("Você tem um lembrete programado") por padrão.
- **Dado** que mudei horários, **então** o app avisa que é preciso exportar e importar de novo, e o `.ics` usa UIDs estáveis para substituir eventos em vez de duplicar (comportamento a validar nos dois calendários).
- **Botão "Criar alarme"** por horário de medicamento: Android abre o Relógio preenchido; iPhone usa um Atalho instalado uma vez. Recurso de melhor esforço, validado em aparelho real antes de entrar.

### H8 — Backup (Google Drive pelo Compartilhar)
- **Quando** exporto, **então** o app pede uma senha, gera arquivo JSON versionado cifrado (PBKDF2 600k + AES-256-GCM + AAD com versão) e abre o Compartilhar do sistema (Salvar no Drive, Arquivos etc.).
- **Quando** importo com senha errada, arquivo adulterado ou versão futura, **então** rejeita sem alterar os dados atuais.
- Importação válida substitui tudo numa transação única; falha no meio não deixa estado parcial.

### H9 — Excluir dados
- Excluir tudo ou por módulo, com confirmação.

## 5. Fora de escopo deste corte
Dieta, Foco, Ciclo menstrual, gamificação/XP (próximo corte, na mesma arquitetura); sincronização entre celulares; login; servidor; integração direta com a API do Google Drive; Apple Health/Health Connect; IA; bases externas de alimentos/exercícios; telemetria.

## 6. Requisitos não funcionais
- **Offline:** service worker com precache de todo o app; zero requisição de rede após instalação (verificado por teste).
- **Privacidade/LGPD:** dados só no aparelho; nenhum SDK de terceiros; texto genérico em lembretes por padrão.
- **Desempenho:** abrir em < 2 s num Android de entrada; bundle inicial < 300 KB gzip.
- **Acessibilidade:** alvos ≥ 44 px, contraste AA, rótulos para leitor de tela.
- **Tempo:** fatos em UTC + fuso IANA; recorrência em hora local (`device_local`).
- **Qualidade:** domínio (recorrência, fila de treino, janela de água, .ics, backup) em TypeScript puro, sem dependência de UI, com testes unitários (Vitest); jornadas com Playwright em modo offline.

## 7. Restrições técnicas
- Hospedagem: repositório privado no GitHub do Pedro + Cloudflare Pages ou Netlify (grátis), só para a primeira instalação e atualizações.
- iOS: instalar pelo Safari → Compartilhar → Adicionar à Tela de Início. Armazenamento de PWA instalado não sofre a limpeza de 7 dias do Safari, mas o backup continua recomendado.

## 8. Riscos
- iOS pode apagar dados do PWA se o aparelho ficar sem espaço → lembrete periódico de backup.
- Importação de `.ics` repetida pode duplicar eventos em algum calendário → validar UID/atualização em aparelho real; plano B é exportar num calendário dedicado.
- Alarmes por Atalho no iPhone dependem de ação manual dela na primeira vez.
