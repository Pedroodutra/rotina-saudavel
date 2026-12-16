# Plano de Produto, Arquitetura e Execução
## Aplicativo de Rotina Saudável — iOS e Android

**Versão:** 2.3 — especificação consolidada e fechada (Gate 0)  
**Data da revisão:** 15 de dezembro de 2026  
**Base:** Plano_Rotina_Saudavel_v2_2_1  
**Status:** especificação funcional, técnica e de dados consolidada; Gate 0 fechado; Gate 1 autorizado

**Regra de precedência:** esta v2.3 substitui as versões 2.0, 2.1, 2.2 e 2.2.1 para implementação. Em caso de divergência com notas, protótipos, mensagens ou versões anteriores, prevalecem as decisões e contratos desta v2.3. Mudança posterior exige registro de decisão, impacto e revisão dos testes afetados.

---

## 0. Resumo executivo

O produto será um organizador pessoal de rotina saudável para iOS e Android. Ele terá quatro áreas principais: **Treino**, **Água**, **Dieta + Medicamentos** e **Foco**. Um perfil simples, uma agenda compartilhada e uma camada de progressão conectam os módulos.

A proposta central permanece: ajudar a pessoa a lembrar, registrar com pouco atrito e visualizar consistência. O aplicativo será **local-first**, funcionará sem conta e sem conexão com a internet, e não dependerá de servidor para executar suas funções essenciais.

A revisão mantém React Native + Expo + TypeScript + SQLite e consolida as decisões críticas. A v2.3 também fecha os contratos que ainda estavam implícitos na v2.2.1: vínculo entre ocorrência e registro, estado persistido da fila de Treino, idempotência de notificações e estornos, exclusão por módulo, restauração e integridade do schema.

1. O banco local será criptografado com SQLCipher. A inicialização valida a presença do SQLCipher antes de aplicar a chave, aplica a chave antes de qualquer leitura do schema e detecta divergência entre banco e chave sem apagar dados automaticamente.
2. A agenda de ocorrências futuras será separada dos registros factuais. `recurrence_plans` é a entidade comum de agendamento com integridade referencial para `schedule_occurrences`. A fila de Treino terá apenas a próxima ocorrência ativa.
3. Os lembretes serão pontuais, dentro de uma janela móvel de sete dias e de um orçamento interno de 50 solicitações pendentes. Medicamentos ocupam as primeiras vagas; as vagas restantes são distribuídas entre Treino, Água e Foco. `skip` e `snooze` afetam uma ocorrência específica; entrega continua sendo melhor esforço.
4. O aplicativo não calculará TDEE, déficit, dose, meta clínica de hidratação nem gasto calórico do treino no MVP. A pessoa poderá registrar dados e configurar metas próprias, sem o app se apresentar como nutricionista ou prescritor.
5. O registro menstrual será opcional e descritivo. O MVP não estimará fases nem mudará treinos automaticamente.
6. A gamificação premiará comportamentos de baixo risco, usando `xp_ledger` com `reward_key` estável e lançamentos de estorno (`reversal`) para correções, sem apagar silenciosamente o histórico.
7. Sincronização, IA, bloqueio de outros aplicativos, bloqueio biométrico/PIN do app, gacha aleatório, integrações de saúde e bancos externos de alimentos/exercícios ficam fora do primeiro lançamento. Backup manual criptografado (Argon2id/PBKDF2 fallback + AES-256-GCM) e importação versionada entram no MVP para permitir portabilidade sem depender de nuvem. A proteção visual do App Switcher fica no Gate 6, não bloqueia o MVP nem é tratada como bloqueio de acesso ao aplicativo.

**Estimativa revisada:** 18 a 24 semanas de trabalho focado para uma pessoa com experiência suficiente em desenvolvimento mobile, incluindo validação em aparelhos reais, segurança, testes e publicação. A estimativa não presume que o Gate 1 será aprovado: uma incompatibilidade estrutural de SQLCipher, criptografia ou backup exige resolver a prova técnica antes de seguir. Em dedicação parcial ou durante aprendizado da stack, a previsão deve ser ampliada; 10 a 12 semanas não é uma estimativa segura para quatro módulos multiplataforma com notificações e criptografia.

### Decisão de produto

O MVP será um aplicativo de bem-estar e organização de hábitos para adultos. Não será apresentado como dispositivo médico, ferramenta de diagnóstico, tratamento, monitoramento clínico ou calculadora de dosagem. A finalidade pretendida e as funcionalidades devem permanecer coerentes com esse limite. A RDC 657/2022 exclui softwares de bem-estar de seu escopo, mas uma mudança de finalidade pode alterar a análise regulatória. [R14]

---

## 1. Contrato do produto

### 1.1 Problema que resolve

Rotinas saudáveis deixam de acontecer porque a pessoa esquece, registrar exige esforço ou o progresso não fica visível. O aplicativo reduz esses atritos por meio de:

- lembretes locais configuráveis;
- registros rápidos dentro do aplicativo e, onde o sistema permitir, por ações na notificação;
- uma visão diária única;
- histórico simples e progresso sem punição.

### 1.2 Público e limites do MVP

- **Público inicial:** adultos com 18 anos ou mais.
- **Idiomas:** português do Brasil no lançamento.
- **Unidades:** sistema métrico, mililitros, quilogramas, centímetros e horário de 24 horas.
- **Plataformas:** iOS e Android, com validação em aparelhos físicos.
- **Conta:** não haverá conta, login ou perfil remoto no MVP.
- **Conectividade:** funções principais disponíveis offline; nenhum servidor próprio será necessário.
- **Dados:** pertencem à pessoa e ficam no aparelho, exceto quando ela exportar manualmente.

O público do MVP é exclusivamente adulto. No primeiro onboarding, antes de criar perfil ou registrar qualquer dado, a pessoa deverá confirmar explicitamente que tem 18 anos ou mais. Se responder “não” ou não confirmar, o app bloqueia o acesso aos módulos e encerra o onboarding; não existe modo parcial para menores. Não coletar data completa de nascimento: guardar apenas `adult_confirmed_at`, a versão do texto e o resultado da autodeclaração. A confirmação é uma barreira de produto, não uma verificação documental de idade.

### 1.3 O que o produto promete

- Organizar planos e horários definidos pela própria pessoa.
- Registrar sessões, refeições, água, medicamentos e foco.
- Mostrar histórico e consistência com linguagem neutra.
- Funcionar offline e manter os dados localmente protegidos.

### 1.4 O que o produto não promete

- Diagnosticar, prevenir, monitorar ou tratar doenças.
- Calcular ou recomendar doses de medicamentos ou suplementos.
- Recomendar dieta, déficit calórico, ingestão de água ou prescrição de treino individualizada.
- Garantir que uma notificação será apresentada em determinado minuto.
- Substituir médico, nutricionista, psicólogo, fisioterapeuta ou profissional de educação física.
- Sincronizar ou recuperar automaticamente os dados após perda do aparelho.

---

## 2. Escopo fechado do MVP

| Área | Entra no MVP | Fica para fase posterior |
|---|---|---|
| Perfil e preferências | Nome opcional, unidades, fuso horário, preferências de lembrete/snooze, confirmação 18+, peso opcional | Perfil clínico, condições médicas, integrações externas |
| Treino | Catálogo inicial curado, divisões livres, exercícios, séries, repetições, carga, RIR opcional, descanso, histórico e gráficos básicos | IA, periodização automática, vídeos, sincronização com wearables |
| Água | Janela diária inclusiva (sem cruzar meia-noite), quantidade configurável por lembrete, registro manual, meta pessoal opcional e histórico | Meta clínica calculada, garrafa inteligente, ajuste por clima |
| Dieta | Refeições, alimentos cadastrados pela pessoa, porções e macros/calorias inseridos ou editados manualmente, modelos de refeição, metas manuais opcionais | Recomendação calórica/macros, leitor de código de barras, foto do prato, base externa integrada |
| Medicamentos e suplementos | Itens cadastrados pela pessoa, instrução em texto, recorrência, prioridade e registro de tomada/não tomada/atrasada | Cálculo de dose, interação medicamentosa, estoque, compartilhamento com profissional de saúde |
| Foco | Planos por atividade, recorrência, janela, cronômetro, pausas e totais | Bloqueio de apps, integração com calendários externos |
| Ciclo menstrual | Registro opcional de início do sangramento, sintomas e energia | Previsão de fase, ovulação, recomendações de treino por fase, análise estatística pessoal |
| Gamificação | XP moderado para treino e foco, níveis, marcos e itens cosméticos determinísticos | Gacha, compras, desafios sociais e ranking |
| Agenda | Ocorrências locais, linha do tempo, lembretes pontuais e ações compatíveis por plataforma | Agenda compartilhada, nuvem, múltiplos dispositivos |
| Privacidade e segurança | SQLCipher, chave no SecureStore, backup JSON criptografado com importação, CSV consciente, ocultação no alternador de apps e exclusão total | Sync E2E, bloqueio biométrico/PIN do app, compartilhamento contínuo e backup automático na nuvem |

### 2.1 Critério de inclusão

Uma funcionalidade só entra no MVP se cumprir simultaneamente três condições: resolve um dos três problemas centrais (lembrar, registrar ou visualizar); pode operar sem servidor; e possui comportamento verificável no iOS e no Android.

### 2.2 Fora do MVP, sem exceção implícita

Não adicionar durante a implementação: Open Food Facts, TACO incorporada, free-exercise-db/wger importado, Apple Health, Health Connect, IA, modelos locais, rede social, assinatura, publicidade, telemetria de saúde, bloqueio de aplicativos, bloqueio biométrico/PIN do app ou sincronização. Cada item exige nova decisão, revisão de licença/privacidade e critérios próprios. Funcionalidade fora do MVP não pode entrar como dependência indireta, SDK instalado sem uso, tela escondida, flag experimental ligada ou “atalho temporário”.

---

## 3. Regras de segurança e experiência

1. **A pessoa controla o plano.** Pode pausar, editar, pular ou excluir sem perder acesso às funções principais.
2. **Descanso não é falha.** Dias sem treino planejado não prejudicam a consistência.
3. **Não há punição por interrupção.** Não reduzir XP, apagar níveis ou zerar sequências por um dia não cumprido.
4. **Não recompensar excesso.** Volume de água, déficit calórico, restrição alimentar, cargas máximas, medicamentos tomados e duração sem pausa não geram bônus.
5. **Não interpretar silêncio como fato.** O aplicativo não pode afirmar que a pessoa não tomou um medicamento ou não bebeu água apenas porque não registrou.
6. **Notificação não é prova.** Agendar uma notificação não comprova que ela foi exibida, vista ou atendida.
7. **Estimativas sempre identificadas.** Qualquer cálculo futuro deve mostrar fonte, premissas, limitações e data da metodologia.
8. **Sem dark patterns.** Não usar culpa, urgência artificial, alertas alarmistas, perda de itens ou pressão para manter uma sequência.

---

## 4. Especificação funcional dos módulos

### 4.1 Perfil e preferências

O perfil será pequeno para reduzir coleta de dados. Campos do MVP:

- nome de exibição opcional;
- maioridade confirmada;
- unidade de peso e volume;
- fuso horário IANA atual;
- preferências de notificações, duração padrão de snooze e privacidade de tela bloqueada;
- preferências de descanso/agenda (dias permitidos para treino e permissão para treinar fora dos dias configurados).

Altura, peso, sexo usado em fórmulas, nível de atividade e condições médicas não serão obrigatórios no perfil. Peso poderá ser registrado opcionalmente como uma medida pessoal em `weight_logs`, sem gerar automaticamente metas ou recomendações. Não coletar diagnóstico como “diabetes” apenas para personalizar lembretes; essa informação não é necessária ao funcionamento do MVP.

### 4.2 Treino

**Objetivo:** permitir que a pessoa monte e registre a própria rotina de musculação ou atividade física, mantendo histórico consistente.

#### Catálogo

Cada exercício terá:

- nome e instrução curta original;
- grupamento primário;
- grupamentos secundários opcionais;
- equipamento;
- tipo de exercício;
- `tracking_mode`: `weight_reps`, `bodyweight_reps` ou `duration_seconds`;
- unidade e incremento de carga sugerido, quando aplicável;
- observação de execução editável.

`weight_reps` registra carga externa e repetições; `bodyweight_reps` registra repetições com carga adicional opcional, sem inferir automaticamente o peso corporal; `duration_seconds` registra duração de isometrias ou atividades por tempo. Dupla progressão e estimativa de 1RM (Epley) só se aplicam a `weight_reps`. Nos outros modos, o histórico usa a métrica própria (repetições, carga adicional ou segundos), sem converter para 1RM.

O catálogo inicial será pequeno e revisado manualmente. Não incorporar bases de terceiros até verificar licença, atribuição, direito de redistribuição, imagens e condições de uso comercial. Não presumir que um repositório “aberto” permite copiar todo o conteúdo para um aplicativo publicado.

#### Divisões e montagem

A pessoa poderá criar divisões AB, ABC, ABCDE, full body ou qualquer sequência nomeada. Cada dia terá exercícios, séries planejadas, faixa de repetições, descanso e RIR opcional. Nenhum modelo será obrigatório e o aplicativo não prescreverá volume semanal por nível de experiência no MVP.

#### Registro da sessão

- A sessão começa a partir de um dia da divisão ou de um treino livre.
- Cada série registra carga, repetições e RIR opcional (ou duração em segundos, conforme `tracking_mode`).
- A tela sugere os últimos valores registrados, mas a pessoa confirma ou altera.
- Séries de aquecimento podem ser identificadas e não entram no volume de trabalho.
- A sessão só fica concluída após confirmação explícita.
- Salvar a sessão e seus eventos de histórico acontece em uma única transação local.

#### Volume semanal

O aplicativo poderá exibir o número de séries registradas por grupamento, sem afirmar que existe um volume ideal universal. A regra de contar uma série secundária como meia série é uma heurística de visualização, não uma medida fisiológica validada; se usada, deve ser explicada e configurável. Não mostrar alertas rígidos do tipo “mais de 10 séries por sessão é inútil”.

A revisão de evidências do ACSM publicada em 2026 aponta associação entre volumes mais altos (por exemplo, 10 ou mais séries semanais) e hipertrofia, mas isso não transforma um corte único em prescrição para todas as pessoas. O aplicativo deve acompanhar o que foi feito, não decidir o treino da pessoa. [R12]

#### Progressão

A dupla progressão será apenas uma sugestão:

- cada exercício possui faixa de repetições e séries planejadas;
- se todas as séries válidas atingirem o limite superior da faixa mantendo o RIR configurado, o aplicativo poderá sugerir o menor incremento disponível;
- a pessoa confirma a alteração;
- o aplicativo nunca aumenta carga automaticamente;
- exercícios com dor, desconforto ou observações pessoais podem ser editados ou interrompidos sem penalidade.

O 1RM estimado por Epley poderá ser exibido como tendência em séries de até 10 repetições, sempre com rótulo de estimativa. Não será usado como medição real nem dará XP ou prêmio.

#### Timer de descanso

Guardar `started_at` e `ends_at` como instantes absolutos. Ao voltar ao aplicativo, calcular o tempo restante pela diferença entre o horário final e o horário atual. O aviso de fim será uma notificação local de melhor esforço. O timer não depende de JavaScript executando continuamente em segundo plano.

#### Agenda de treinos

A divisão será uma fila circular de sessões. Comportamento definido:

- treino concluído: fecha a ocorrência atual e avança o ponteiro exatamente uma vez;
- treino explicitamente pulado: fecha a ocorrência como `skipped`, registra o motivo `skipped_by_user` e avança exatamente uma vez;
- treino sem registro: permanece pendente e é reprojetado para a próxima data permitida, sem avançar o ponteiro;
- dia de descanso: não cria ocorrência de treino;
- treino fora dos dias configurados: permitido apenas se a pessoa ativar essa preferência;
- editar a divisão cria uma nova revisão do plano e não altera sessões ou snapshots históricos.

**Regra de geração:** a fila persistirá somente uma ocorrência de Treino ativa por vez: a próxima sessão do ponteiro. B e C não serão pré-gerados como compromissos ativos enquanto A estiver pendente. A agenda geral pode projetar 30 dias para outros módulos; para Treino, as próximas datas serão calculadas sob demanda e apenas a próxima ocorrência será gravada/agendada. Se a data permitida mudar, a mesma `occurrence_key` será atualizada para a nova data, a notificação antiga será cancelada e uma nova será planejada. Concluir ou pular fecha essa ocorrência e cria a seguinte. Assim a tela Hoje e o planejador nunca exibem sessões futuras incompatíveis com a fila.

O sistema não deve marcar automaticamente um treino como “perdido” por falta de registro. A interface usará “não registrado” ou “pendente”.

### 4.3 Água

**Objetivo:** lembrar e facilitar o registro, sem transformar uma fórmula geral em prescrição individual.

A pessoa configura início e fim da janela, frequência em minutos e quantidade sugerida para cada lembrete. Pode registrar água manualmente em qualquer horário com valores rápidos configuráveis.

**Regras da janela diária:**
- Início (`window_start_local`) e fim (`window_end_local`) são **ambos inclusivos**; a expansão usa `inicio + k × intervalo`, enquanto o horário calculado não ultrapassar o fim. O fim aparece como lembrete quando coincide com um passo (ex.: `08:00` às `22:00` a cada `60` minutos gera `15` horários: 08:00, 09:00, ..., 22:00).
- No MVP, a janela **não pode cruzar a meia-noite** (`window_start_local <= window_end_local`) e o intervalo mínimo é `15` minutos.
- Quantidade diária: `floor((fim_minutos - inicio_minutos) / intervalo_minutos) + 1`. O horário final não é acrescentado artificialmente quando não coincide com o passo.
- `recurrence_plans` é a única fonte de verdade para início, fim e intervalo; `water_settings` contém apenas a quantidade sugerida e a meta pessoal opcional. A configuração do módulo vincula-se a um plano com `module_type = 'water'` e `recurrence_type = 'daily_window'`.
- Cada horário gerado vira uma ocorrência pontual em `schedule_occurrences`, com chave estável por plano, data local e horário nominal.

**Indicador em `WaterSettings`:** exibir em tempo real a quantidade de lembretes diários e a cobertura da janela móvel atual, usando a quantidade de ocorrências de Água que o planejador efetivamente conseguiu reservar depois de priorizar Medicamentos e distribuir as vagas restantes. O cálculo não deve contar vagas que foram consumidas por Treino ou Foco:

$$\text{Cobertura de água (dias)} = \min\left(7,\ \frac{\text{ocorrências de Água agendadas na janela de 7 dias}}{\text{lembretes diários de água}}\right)$$

A cobertura é uma estimativa operacional de notificações agendadas, não uma estimativa de hidratação nem uma garantia de entrega. Se o resultado for fracionário, a interface mostra uma casa decimal e também informa quantos horários ficaram sem notificação.

Regras de registro:

- lembrete e consumo são registros diferentes;
- o total diário soma apenas os registros efetivamente inseridos;
- lembretes ignorados não contam como consumo nem como falha;
- não aumentar a dose seguinte para “compensar atraso”;
- não enviar alertas para beber grandes volumes em pouco tempo;
- ultrapassar a quantidade configurada não gera XP;
- a pessoa pode desativar o módulo sem afetar os demais.

**Correção científica:** os valores EFSA de 2,0 L/dia para mulheres e 2,5 L/dia para homens são referências de ingestão adequada de água total, incluindo água de alimentos e todas as bebidas, sob condições moderadas. Não são metas universais de água pura nem justificam a fórmula `30 ml × peso + 500 ml/h de treino`. [R8] Por isso, o MVP não gera meta automática por peso ou duração de treino.

Se a pessoa quiser acompanhar uma meta, poderá inserir uma meta pessoal (`daily_goal_ml`). A interface avisará que necessidades variam com clima, alimentação, atividade, gravidez/lactação e condições de saúde, e que restrições de líquidos definidas por profissional devem prevalecer.

### 4.4 Dieta

**Objetivo:** registrar refeições e acompanhar dados que a própria pessoa informou.

No MVP:

- criar refeições e modelos como café da manhã, almoço, lanche e jantar;
- cadastrar alimentos manualmente com nome, porção-base e valores nutricionais informados;
- cada alimento define uma porção-base e unidade (`g`, `ml` ou `unit`), por exemplo 100 g, 100 ml ou 1 unidade;
- cada item consumido guarda quantidade ingerida e snapshot nutricional da porção-base vigente naquele registro;
- alterar a quantidade consumida recalcula os totais a partir do snapshot, nunca da versão atual do catálogo;
- salvar refeições-modelo (`meal_templates` + `meal_template_items`) para registrar em poucos toques;
- editar um item sem precisar apagar a refeição inteira;
- mostrar totais de ingestão informada por dia e semana;
- permitir metas manuais opcionais (`diet_goals`), sem recomendação automática.

**Fórmula de conversão nutricional:** todos os valores são armazenados como inteiros escalados (quantidades em milésimos da unidade-base, energia em milésimos de kcal e macronutrientes em mg) e calculados com aritmética inteira e arredondamento *half-up* no armazenamento do total do item, arredondando para exibição apenas na camada de interface (ex.: `Math.round(milli_kcal / 1000)` para kcal inteiras):

$$E_{\text{consumida}} = \left\lfloor \frac{E_{\text{porção-base}} \times Q_{\text{consumida}} + \lfloor Q_{\text{porção-base}} / 2 \rfloor}{Q_{\text{porção-base}}} \right\rfloor$$

A mesma fórmula proporcional aplica-se exatamente a `protein_total_mg`, `carbs_total_mg` e `fat_total_mg`.

Não calcular gasto diário com fator de atividade mais MET do treino. Não somar “calorias queimadas” ao orçamento alimentar. Não recomendar déficit de 10–20%, superávit, macros por quilo ou piso calórico baseado na TMB. A equação de Mifflin–St Jeor estima gasto energético de repouso, não mede o gasto total individual; uma revisão encontrou erro superior a 10% em aproximadamente 25% das estimativas de repouso em adultos com obesidade e não identificou equações precisas para estimar gasto total nesse grupo. [R7][R9]

Também não usar a regra estática de 7.700 kcal por kg para recalibrar gasto ou prometer determinada perda de peso; mudanças de peso envolvem compensações e adaptações que tornam essa regra inadequada como previsão individual simples. [R11]

**Base de alimentos:** nenhuma base externa será incorporada no MVP. A pessoa cria seus próprios alimentos. Uma futura importação de TACO ou Open Food Facts exige revisão de licença, atribuição, direito de redistribuição, qualidade, atualização e origem dos dados antes de entrar no aplicativo.

### 4.5 Medicamentos e suplementos

**Objetivo:** organizar lembretes definidos pela pessoa e registrar o que ela informou que aconteceu.

Cada item terá nome, instrução/dose em texto livre, recorrência, horários, data de início/fim opcional e prioridade escolhida pela pessoa (`high` ou `normal`, padrão `high`). A aplicação não interpreta o texto da dose e não calcula quantidades. A prioridade alta é apenas uma preferência de reserva de notificações; não significa urgência clínica. Ao criar o `recurrence_plans` de um medicamento, persistir `priority_level = 'high'` por padrão; a pessoa pode escolher `normal`. O serviço deve manter a prioridade do módulo e o campo da recorrência sincronizados em qualquer edição. Cada registro factual de tomada guarda snapshot imutável do nome, instrução/dose em texto, horário planejado e versão do plano no momento do registro. Alterar instrução/dose cria uma nova revisão do plano, preservando o histórico anterior.

Estados factuais em `medication_logs` (somente após ação explícita):

- `taken`: pessoa informou que tomou;
- `taken_late`: pessoa informou tomada fora do horário;
- `not_taken`: pessoa informou que não tomou.

`snoozed` é estado temporário do agendamento (`schedule_occurrences.snooze_until`), não um fato de tomada. `unanswered` é estado operacional da ocorrência somente quando o plano tiver um `response_window_minutes` configurado e o prazo vencer sem resposta; nunca será convertido automaticamente em `not_taken`, nunca gera `medication_log` e a interface deve usar linguagem como “sem resposta registrada”, não “dose perdida”. Sem prazo configurado, a ocorrência permanece pendente até ação explícita. Se uma dose for marcada como não tomada, o aplicativo não recomendará dobrar a próxima. A pessoa deverá consultar a prescrição ou um profissional de saúde.

Privacidade:

- texto da notificação será genérico por padrão (“Você tem um lembrete programado”);
- mostrar nome e instrução/dose na tela bloqueada será uma preferência explícita registrada em `consent_records`;
- não haverá XP por dose tomada;
- notificações não serão anunciadas como garantia de horário ou substituto de dispositivo médico;
- nenhum cálculo de insulina, glicemia, carboidratos ou interação medicamentosa entra no produto.

A finalidade pretendida e as alegações comerciais precisam permanecer no âmbito de organização/bem-estar. A RDC 657/2022 e as orientações da Anvisa distinguem software de bem-estar de software com indicação médica; funcionalidades futuras com finalidade de prevenção, diagnóstico, tratamento ou monitoramento clínico exigem nova avaliação regulatória. [R14]

### 4.6 Foco

Cada atividade terá nome, duração-alvo, recorrência, janela opcional e meta semanal (`focus_plans`, com `revision` e `archived_at`). A pessoa poderá iniciar, pausar, retomar e encerrar uma sessão. Cada `focus_sessions` registra `activity_name_snapshot`, `target_duration_seconds_snapshot` e `plan_revision_snapshot` no início da sessão, garantindo que renomear ou editar a meta de um plano não altere o diário histórico.

Modelo de tempo válido:

`tempo_valido = (ended_at - started_at) - soma_das_pausas`

As pausas serão intervalos próprios, não apenas um contador em memória. Sessões abertas serão recuperadas ao reabrir o app por meio dos horários persistidos. Mudança de fuso não pode alterar duração decorrida.

Não haverá bônus por sessão longa sem pausa. O módulo não bloqueará outros aplicativos no MVP.

**Recuperação de sessão vencida:** se o app for reaberto depois de `target_ends_at` e a sessão ainda estiver ativa, nunca preencher `ended_at = now` automaticamente. Mostrar uma confirmação com três opções: registrar até o horário-alvo (`target_ends_at`), ajustar manualmente o horário final para um instante entre `started_at` e `now`, ou descartar a sessão. A escolha fica registrada em `end_confirmation_source` como encerramento confirmado pela pessoa. Em uma sessão ativa ou pausada, `ended_at` permanece nulo; ao concluir ou descartar, o estado e o horário final são persistidos na mesma transação. O XP é calculado sobre o tempo válido confirmado e permanece sujeito ao teto de 60 minutos por atividade/dia (somando todas as sessões concluídas daquela atividade na mesma `local_date`) e, adicionalmente, ao limite da duração-alvo planejada por sessão. Tempo excedente pode aparecer no histórico ajustado, mas não gera XP extra. Para descanso de Treino, o `rest_timer_session` persiste `started_at`, `ends_at` e a duração planejada. Ao retornar após o término, mostrar apenas `00:00`/“descanso concluído”; nunca acumular tempo extra nem XP. O MVP permite um único cronômetro de Foco ativo/pausado por vez; os timers de descanso são vinculados à sessão de Treino e não concedem XP.

### 4.7 Ciclo menstrual

O registro será opcional e descritivo:

- início do sangramento;
- sintomas selecionados pela pessoa;
- energia percebida em escala simples;
- observações livres opcionais.

Não prever ovulação, não afirmar uma fase hormonal como fato, não ajustar carga automaticamente e não sugerir treino “ideal” por fase. A evidência atual não sustenta uma recomendação universal robusta de periodização por fase; uma posição prática publicada em novembro de 2026 recomenda abordagem individual, observação por pelo menos três meses e decisões guiadas principalmente por sintomas e padrões repetidos. [R13]

Qualquer análise futura será fase posterior, dependerá de histórico suficiente, explicará limitações e nunca será apresentada como diagnóstico. Os registros do ciclo terão controles de privacidade separados (`consent_records`) e poderão ser apagados sem apagar os demais módulos.

---

## 5. Gamificação sem incentivo nocivo

A gamificação existe para reforçar constância, não intensidade ou obediência a metas de saúde.

### 5.1 Regras do MVP

- Treino concluído e confirmado: **40 XP** por ocorrência planejada, no máximo uma vez por ocorrência.
- Foco: **1 XP por cada bloco completo de 5 minutos válidos**, limitado a **12 XP (60 minutos elegíveis) por atividade (`focus_plan_id`) por `local_date`**. O cálculo soma os segundos elegíveis das sessões concluídas da mesma atividade no dia antes de aplicar `floor(total_segundos / 300)`, evitando perder frações de 5 minutos entre sessões. Para cada nova sessão, credita-se apenas a diferença entre o XP-alvo acumulado e o XP líquido já lançado. Cada sessão é limitada adicionalmente à duração-alvo (`target_duration_seconds_snapshot`) registrada no início; tempo excedente pode aparecer no histórico, mas não gera XP.
- Água, dieta, medicamentos e ciclo: sem XP por volume, consumo, restrição, dose, fase ou dado de saúde. Podem exibir histórico e marcos neutros, mas não terão recompensas ligadas a comportamento clínico.
- Sem bônus por recorde pessoal, déficit, jejum, volume de água, peso perdido, dose tomada ou ausência de pausa.

Os valores ficam em uma tabela de regras versionada. Uma alteração futura não modifica recompensas históricas.

### 5.2 Níveis

Definir XP acumulado necessário para alcançar o nível `n`:

`limiar(n) = floor(100 × (n - 1)^1,5)`, com nível 1 iniciando em zero.

A fórmula representa XP acumulado total, não o custo isolado de cada nível. A interface deve mostrar progresso até o próximo nível.

### 5.3 Idempotência, `reward_key` e integridade do `xp_ledger`

O `xp_ledger` opera como livro-razão financeiro imutável (append-only) para lançamentos e estornos:

- **`reward_key`:** chave estável da recompensa lógica (ex.: `training:occ:<occurrence_key>` ou `focus:session:<session_id>`), nunca apenas o ID técnico do evento gerado. Um índice único parcial `UNIQUE (reward_key) WHERE entry_type = 'award'` impede que a mesma recompensa lógica seja creditada duas vezes. Um segundo índice parcial único em `reverses_ledger_id` impede estornar duas vezes o mesmo award.
- **`entry_type`:** `award` (crédito positivo) ou `reversal` (estorno negativo).
- **`reverses_ledger_id`:** referencia o lançamento `award` estornado quando `entry_type = 'reversal'`.
- **`source_event_id`:** FK para `activity_events(id)` com `ON DELETE RESTRICT` (sem exclusão em cascata).
- **`xp_amount`:** positivo para `award` e negativo para `reversal`.
- **`activity_ref_id` e `local_date`:** indexados para calcular o saldo líquido diário de Foco (`SUM(xp_amount)`).

**Política de correção e exclusão:**
- Uma correção ou exclusão individual de sessão cria um lançamento `reversal` no `xp_ledger` (e um evento de correção em `activity_events`), nunca apaga silenciosamente a movimentação anterior.
- A mesma ocorrência lógica (`reward_key` de treino ou sessão) nunca gera recompensa duplicada mesmo após exclusão/recriação.
- No Foco, o saldo elegível do dia é recalculado sobre as sessões válidas, mantendo o teto de 12 XP por atividade/dia. A sessão concluída é imutável para fins de recompensa; uma correção pós-conclusão exige estorno integral do award daquela `reward_key`, e a mesma sessão lógica não pode receber novo award. Uma nova sessão é uma nova atividade real e continua sujeita ao teto diário.
- A exclusão completa de um módulo (ou exclusão total do app) apaga dados, eventos e entradas correspondentes do `xp_ledger` na mesma transação.

### 5.4 Sequências e coleções

Não haverá sequência punitiva nem perda de nível. A tela mostrará percentual semanal de planos cumpridos, contando apenas atividades planejadas e excluindo descanso. Itens cosméticos serão desbloqueados por marcos determinísticos. Gacha, probabilidades aleatórias e sistema de pity ficam fora do MVP.

---

## 6. Stack técnica fechada

| Camada | Escolha | Regra de uso |
|---|---|---|
| Aplicativo | React Native + Expo + TypeScript strict | Um único projeto para iOS/Android; usar SDK estável disponível ao iniciar |
| Navegação | Expo Router | Rotas por arquivo; evitar navegação paralela |
| Persistência | expo-sqlite + Drizzle ORM | SQLite é fonte da verdade; migrations versionadas e incluídas no bundle |
| Criptografia local | SQLCipher via expo-sqlite | `useSQLCipher` ativo nas duas plataformas e verificação de `PRAGMA cipher_version` obrigatória |
| Chaves | expo-secure-store | Armazenar chave aleatória do banco; nunca hardcode, log ou AsyncStorage |
| Notificações | expo-notifications | Um único adaptador nativo/lógico; comportamento validado em aparelhos reais |
| Tarefas de notificação | expo-task-manager | Somente quando necessário; não assumir execução garantida no iOS |
| Estado temporário | Zustand | Apenas estado efêmero de tela; dados duráveis sempre no SQLite |
| Datas e fuso | date-fns + date-fns-tz | Datas locais, fusos IANA e conversões testadas; recorrência limitada a regras simples |
| Gráficos | react-native-gifted-charts | Gráficos básicos; não bloquear entrega dos fluxos essenciais |
| Testes | jest-expo + Testing Library + Maestro | Unitários, integração e jornadas reais |
| Build | EAS Build | Development build desde a primeira semana; Expo Go não serve para validar SQLCipher |

Na data de 15/12/2026, o Expo SDK 58 é a versão estável mais recente publicada, baseada em React Native 0.88. O projeto deve iniciar no SDK estável vigente no dia do Gate 1; se continuar sendo o SDK 58, usar a matriz oficial do SDK, Node.js compatível (linha 22.13+ ou 24.3+), `npx expo install`, Expo Doctor e lockfile versionado. Não atualizar SDK no meio de um gate. Fixar versões reais no `package.json`/lockfile depois da prova técnica; este documento não congela patch releases de bibliotecas. [R1][R2][R3][R4][R20]

### 6.1 Condição de aprovação de Drizzle

Drizzle permanece escolhido, mas a primeira prova técnica deverá confirmar:

- migrations SQL geradas e empacotadas no aplicativo;
- execução de migrations em instalação limpa e atualização;
- transações no driver Expo SQLite;
- compatibilidade do fluxo de migrations com SQLCipher habilitado;
- ausência de dependência de Node APIs indisponíveis no Hermes.

Se a prova falhar por incompatibilidade não corrigível sem grande customização, usar a API `expo-sqlite` diretamente com SQL parametrizado e migrations SQL versionadas. Não criar uma abstração de ORM própria. A decisão de manter Drizzle deve registrar: versão testada, fluxo de migrations, transação real, uso no Hermes e prova de que o runner executa no mesmo banco SQLCipher já inicializado.

### 6.2 Development build e política de conexão são obrigatórios desde o início

Não usar Expo Go como ambiente principal. SQLCipher não é suportado no Expo Go e a documentação informa que um `PRAGMA key` sem SQLCipher pode ser simplesmente ignorado, deixando os dados sem criptografia. O app deve consultar `PRAGMA cipher_version` e interromper a inicialização protegida se o resultado estiver ausente. [R2] Todas as operações persistentes passam por um único gerenciador de conexão, que inicializa a chave, `foreign_keys` e WAL antes de liberar consultas. A API `withExclusiveTransactionAsync()` do Expo abre uma conexão nova; a documentação informa que `PRAGMA foreign_keys` da conexão original não é herdado e não pode ser ligado dentro da transação. Portanto, o MVP não deve usá-la para gravações comuns sem uma estratégia comprovada de inicialização da conexão adicional. Usar `withTransactionAsync()` na conexão já protegida, com fila/mutex central de escrita para impedir que consultas externas entrem acidentalmente na transação. [R21]

### 6.3 Navegação principal: cinco abas

A barra inferior terá exatamente cinco abas, com rótulos curtos:

1. **Hoje** — resumo do dia, próximos compromissos, registros recentes e acesso às ações rápidas.
2. **Treino** — divisões, exercícios, sessão em andamento e histórico de treino.
3. **Saúde** — área única com subabas/segmentos **Água**, **Alimentação** e **Medicamentos**. A pessoa não precisará navegar por três abas comprimidas.
4. **Foco** — planos, cronômetro, pausas e histórico.
5. **Perfil** — preferências, diário menstrual opcional, privacidade, exportação/importação, notificações e informações legais.

O Ciclo menstrual fica dentro de Perfil/Privacidade e só aparece quando ativado. As telas de detalhe e edição são rotas empilhadas ou folhas modais, não novas abas. A lista exata de rotas está no Apêndice A.

---

## 7. Arquitetura interna

### 7.1 Fluxo de dependências

`Tela -> serviço do módulo -> regras puras / repositório -> SQLite`

`Plano recorrente -> gerador de ocorrências -> agenda local -> planejador -> adaptador de notificações -> sistema operacional`

`Registro de domínio -> evento factual -> timeline / estatísticas / gamificação`

Módulos não importam diretamente serviços de outros módulos. A Dieta não chama o módulo Treino para somar calorias; a gamificação não chama o módulo Água para examinar volume. Integrações transversais leem eventos tipados e dados explicitamente permitidos.

### 7.2 Regras de arquitetura

- `core/` contém funções puras: progressão, volume registrado, XP, recorrência, fuso, duração e planejamento de notificações.
- `modules/<nome>/` contém serviço, repositório, tipos e componentes do módulo.
- `timeline/` projeta ocorrências planejadas e eventos factuais em uma visão do dia.
- `db/` contém schema, migrations, seeds próprios e validações.
- `scheduling/` é o único local que conhece `expo-notifications`.
- `security/` gerencia criação/abertura da chave, validação de SQLCipher, exportação, importação e exclusão.

### 7.3 Estrutura de pastas sugerida

```text
app/
  onboarding/
    index.tsx
    idade.tsx
    privacidade.tsx
    preferencias.tsx
    notificacoes.tsx
  (tabs)/
    hoje.tsx
    treino.tsx
    saude.tsx
    foco.tsx
    perfil.tsx
  treino/
  saude/
  foco/
  perfil/

src/
  core/
  db/
    schema/
    migrations/
    seeds/
  modules/
    training/
    water/
    diet/
    medication/
    focus/
    cycle/
  timeline/
  scheduling/
  gamification/
  security/
  shared/

assets/
docs/
tests/
```

A estrutura é uma convenção de organização, não uma justificativa para criar camadas/interfaces vazias. Só abstrair infraestrutura quando existir mais de uma implementação real ou quando testes exigirem um adaptador.

---

## 8. Modelo de dados: corrigindo a ambiguidade da timeline

A ideia de uma timeline compartilhada é mantida, mas **agenda futura e fato realizado não serão o mesmo registro**.

### 8.1 Três conceitos distintos e contrato de agendamento

**A. `recurrence_plans` — entidade comum de agendamento**  
É a tabela central de regras recorrentes e agendamentos. Cada plano proprietário (`training_plans`, `water_settings`, `medication_plans`, `focus_plans`) possui uma FK explícita `recurrence_plan_id` (com `UNIQUE`) apontando para `recurrence_plans(id)`. Triggers do SQLite validam que o `module_type` do plano recorrente corresponde ao tipo do proprietário; o serviço cria proprietário e plano recorrente na mesma transação para não deixar plano órfão.

**B. `schedule_occurrences` — ocorrências planejadas**  
Possui FK real `plan_id REFERENCES recurrence_plans(id) ON DELETE RESTRICT`, eliminando referências polimórficas soltas. Triggers impedem que `schedule_occurrences.module_type` difira do tipo do plano. Uma linha por compromisso previsto:

- `id` UUID;
- `plan_id` (`recurrence_plans.id`) e `module_type` (`training`, `water`, `medication`, `focus`);
- `occurrence_key` estável;
- `scheduled_at_utc`;
- `local_date`, `local_time` e `time_zone_id`;
- `status`: `scheduled`, `completed`, `skipped`, `canceled`, `unanswered`; `unanswered` somente após `response_deadline_utc`;
- `notification_id?` (identificador nativo, não fonte da verdade), `response_deadline_utc?`, `snooze_until?`, `snooze_count`, `delivery_attempt`;
- `created_at` e `updated_at`.

Índice único: `(plan_id, occurrence_key)`. Regenerar agenda não pode duplicar ocorrências.

**C. Registros de domínio e `activity_events` — fatos ocorridos**  
O módulo mantém o dado completo: sessão de treino, série, copo registrado, refeição, dose informada ou sessão de foco. Na mesma transação SQLite, cria-se um evento factual mínimo com `event_key` idempotente, tipo, horário, módulo, tipo/ID do registro de origem e versão do schema do evento. O `source_record_id` é uma referência polimórfica controlada pelo serviço (SQLite não oferece FK direta para uma união de tabelas); os eventos sempre são criados e removidos junto ao registro de origem. Não colocar dose, nome de alimento, sintoma ou texto livre no evento.

O evento factual é append-only. Correções geram nova ação auditável (e estorno no `xp_ledger`) sem apagar silenciosamente o passado; apenas a exclusão de módulo ou exclusão total remove dados pessoais conforme solicitado. O payload genérico não deve copiar dose, sintoma, alimento ou observação médica desnecessariamente.

### 8.2 Projeção da tela Hoje

A tela Hoje combina:

- ocorrências futuras e pendentes;
- registros factuais confirmados;
- itens explicitamente pulados/cancelados.

“Sem registro” não equivale a “não aconteceu”. Só uma ação explícita da pessoa cria `skipped`, `not_taken` ou equivalente.

### 8.3 Tabelas de domínio

- `profile_settings`, `consent_records`, `weight_logs`
- `training_plans`, `training_days`, `training_queue_state`, `exercise_definitions`, `plan_exercises`
- `workout_sessions`, `set_logs`, `rest_timer_sessions`
- `water_settings`, `water_logs`
- `foods`, `meal_templates`, `meal_template_items`, `meal_records`, `meal_items`, `diet_goals`
- `medication_plans`, `medication_logs`
- `focus_plans`, `focus_sessions`, `focus_pauses`
- `cycle_entries`
- `recurrence_plans`, `schedule_occurrences`
- `activity_events`
- `xp_ledger`, `collection_unlocks`

O schema SQL definitivo encontra-se no **Apêndice B**. Ele inclui as chaves estrangeiras, índices únicos parciais, triggers de compatibilidade entre módulo e plano recorrente, estado persistido da fila de Treino e referências das ações de notificação. Não é obrigatório criar todas as tabelas na primeira migration, mas o DDL congelado é o contrato de destino; qualquer divergência precisa ser registrada como decisão antes de implementação.

### 8.4 Integridade

- IDs UUID gerados no dispositivo.
- Chaves estrangeiras habilitadas (`PRAGMA foreign_keys = ON`) e testadas.
- Datas gravadas como instantes UTC; horários recorrentes também guardam data/hora local e fuso IANA.
- Valores e unidades explícitos (`ml`, `g`, `reps`, `seconds`, `milli_kcal`, `mg`).
- Cálculos nutricionais usam aritmética inteira com arredondamento *half-up* no armazenamento do item e arredondamento na exibição; não acumular `float` binário como valor canônico.
- `set_logs`, `meal_items`, `medication_logs` e `focus_sessions` preservam snapshots históricos imutáveis dos atributos exibidos no diário.
- Alterar quantidade de um `meal_item` recalcula usando o snapshot original. Corrigir dados nutricionais do catálogo não reescreve refeições antigas.
- Catálogos editáveis (`exercise_definitions`, `foods`, `medication_plans`, `meal_templates`, `focus_plans`) usam `archived_at` quando já referenciados. O arquivamento remove o item dos seletores, mas mantém FKs e histórico (`ON DELETE RESTRICT`).
- Mudança de prescrição textual em `medication_plans` cria nova versão/plano; não altera instrução histórica.
- Uma única transação grava o registro de domínio, a alteração da ocorrência (quando houver), o evento factual e o lançamento/estorno de XP correspondente. A operação é idempotente e tem chave de ação/recompensa estável.
- Eventos de XP são idempotentes via `reward_key`; cada award pode ter no máximo um reversal integral.
- Migrations são forward-only; nunca editar migration já distribuída.

### 8.4.1 Contrato dos snapshots e dos catálogos

- `set_logs`: guardar `exercise_name_snapshot`, `tracking_mode_snapshot`, `equipment_snapshot` e os valores registrados na unidade do modo. Carga e repetições são opcionais conforme o modo; `duration_seconds` só é válido para `duration_seconds`.
- `meal_items`: guardar `food_name_snapshot`, `base_quantity_milli_snapshot`, `base_unit_snapshot`, `consumed_quantity_milli`, `energy_per_base_milli_kcal_snapshot`, `protein_per_base_mg_snapshot`, `carbs_per_base_mg_snapshot` e `fat_per_base_mg_snapshot`. Os totais são derivados pela fórmula proporcional inteira.
- `medication_logs`: guardar `medication_name_snapshot`, `instructions_snapshot`, `scheduled_at_snapshot` e `plan_version_snapshot`. Não guardar nem inferir que `unanswered` significa que a pessoa não tomou.
- `focus_sessions`: guardar `activity_name_snapshot`, `target_duration_seconds_snapshot` e `plan_revision_snapshot` no início da sessão.
- Snapshots são imutáveis após confirmação. Uma correção do registro deve ser uma ação explícita, com histórico da alteração ou substituição controlada; nunca uma atualização silenciosa causada pela edição do catálogo.

### 8.4.2 Modos de acompanhamento do exercício

`exercise_definitions.tracking_mode` aceita apenas `weight_reps`, `bodyweight_reps` e `duration_seconds`. `set_logs` valida os campos conforme o modo (inclusive via `CHECK` SQL): `weight_reps` exige carga e repetições; `bodyweight_reps` exige repetições e aceita carga adicional opcional; `duration_seconds` exige duração em segundos. Não misturar unidades numa mesma métrica nem calcular Epley fora de `weight_reps`.

### 8.4.3 Integridade entre planos, ocorrências e registros

- `recurrence_plans` é a única fonte de verdade da recorrência; tabelas proprietárias guardam somente atributos próprios do módulo. A janela de Água não é duplicada em `water_settings`.
- `schedule_occurrences.plan_id` referencia `recurrence_plans.id`; a compatibilidade de `module_type` é validada por triggers no próprio banco e por testes de serviço.
- Registros originados de uma ocorrência guardam `occurrence_id` com FK real para `schedule_occurrences(id)`: `workout_sessions`, `water_logs`, `medication_logs` e `focus_sessions`. Uma ocorrência planejada não pode produzir duas ações factuais equivalentes quando a regra do módulo exige resposta única; índices parciais únicos bloqueiam o duplo toque.
- `occurrence_key` é estável dentro do plano e representa a ocorrência lógica, não o ID da notificação do sistema operacional. Para recorrências por horário local, a chave usa plano + data local + horário nominal + identificador do fuso + índice de repetição DST, quando aplicável. Reprojetar a data de uma sessão de Treino mantém a chave.
- A notificação nativa inclui `occurrence_id` e `occurrence_key` em `content.data`. Na reconciliação, o app compara o conjunto persistido com `getAllScheduledNotificationsAsync()`; se o sistema agendou e o app fechou antes de persistir o ID nativo, a ocorrência é localizada pelo dado embutido e não é duplicada.
- Uma ocorrência `completed`, `skipped` ou `canceled` não volta a `scheduled`. Uma correção factual posterior é registrada como evento de correção; não reabre o compromisso. O `unanswered` é apenas operacional, jamais prova de não realização.

### 8.4.4 Exclusão por módulo e política de histórico

A exclusão por módulo é uma ação de privacidade, não uma exclusão lógica silenciosa. Deve ser executada em uma única transação local, seguindo ordem filho-antes-do-pai: estornar e remover primeiro os lançamentos de XP vinculados; remover os eventos factuais do módulo; remover logs e registros dependentes; remover ocorrências relacionadas; remover o plano proprietário; e por último o `recurrence_plan`. Se qualquer passo falhar, a transação inteira sofre rollback. Catálogos usados por outros dados não são apagados: são arquivados. A exclusão total aplica o mesmo princípio, além de remover arquivo, WAL/SHM, chave e arquivos temporários.

### 8.5 Sincronização futura

O MVP não deve ser desenhado como se o sync já existisse. UUIDs e migrations versionadas ajudam, mas não resolvem conflito, duplicidade, exclusão, concorrência ou chaves criptográficas. A fase de sync exigirá projeto separado com outbox, idempotência, resolução de conflitos, modelo de dispositivo, autenticação e ameaça de segurança. Não adicionar API FastAPI/PostgreSQL agora.

---

## 9. Recorrência, datas e fusos horários

### 9.1 Recorrências suportadas

No MVP, suportar somente:

- `once`: uma vez em data/hora;
- `daily`: diariamente;
- `weekly_days`: em dias específicos da semana;
- `interval_days`: a cada N dias, ancorado numa data de início;
- `daily_window`: expansão por janela diária inclusiva de intervalo (`window_start_local <= window_end_local`, sem cruzar meia-noite), gerando os horários locais fixos do dia.

Não aceitar RRULE arbitrária. `rrule` sai da stack inicial porque amplia a superfície de casos sem benefício para as recorrências solicitadas.

### 9.2 Como guardar o tempo

- Fato ocorrido: instante UTC + fuso IANA usado para exibição.
- Horário recorrente: hora local, regra, data de início e `time_zone_id`.
- Duração de foco/descanso: diferença entre instantes absolutos.
- Resumo diário: calculado pelos limites de meia-noite no fuso ativo.

### 9.3 Horário de verão e viagem

A conversão de recorrências precisa de política determinística:

- `timezone_mode = 'device_local'`: manter a hora de parede e atualizar o fuso do plano quando o aparelho mudar de fuso; regenerar apenas ocorrências futuras ainda não respondidas.
- `timezone_mode = 'fixed_zone'`: manter o fuso IANA original do plano; a interface mostra o horário convertido no fuso atual do aparelho.
- horário local inexistente por mudança de relógio: mover para o primeiro minuto válido posterior, preservando `local_time` como horário nominal e gravando `resolved_local_time` como horário efetivo;
- horário local repetido: usar a primeira ocorrência; a chave lógica inclui `fold_index = 0`;
- em mudança de fuso, mostrar resumo do impacto antes de aplicar; para planos de Medicamentos, exigir confirmação explícita e nunca reinterpretar silenciosamente o horário;
- fatos e timers continuam como instantes UTC; a mudança de fuso não muda duração decorrida nem reescreve fatos históricos.

Cobrir esses casos com testes automatizados. A escolha `device_local`/`fixed_zone` deve ser visível nas configurações de cada plano, com `device_local` como padrão.

---

## 10. Motor de notificações

### 10.1 Princípio

A base local é a fonte da verdade. O sistema operacional recebe uma projeção limitada das próximas ocorrências. Se a pessoa negar permissões, o app continua funcionando e mostra os compromissos dentro da tela Hoje.

### 10.2 Planejamento: notificações sempre pontuais

A agenda interna projeta até 30 dias para a interface (exceto Treino, que mantém apenas a próxima ocorrência da fila), mas o sistema operacional recebe somente notificações pontuais dentro de uma janela móvel de **sete dias**. Não usar gatilhos nativos recorrentes no MVP: eles dificultam cancelar, pular ou adiar apenas a ocorrência do dia sem afetar as próximas. O limite de 50 é um orçamento interno do produto, não uma afirmação de limite universal do iOS ou Android. Ele se aplica às solicitações de lembretes derivadas de `schedule_occurrences`; notificações de conclusão de timers ativos de Foco/descanso são alertas transitórios separados, limitados a no máximo um timer de Foco aberto e um timer de descanso em execução. O Gate 1 deve verificar a capacidade total real do sistema e impedir duplicações desses alertas.

Cada notificação aponta para uma única `occurrence_key`. Uma ocorrência diária/semanal ou de janela de água gera uma solicitação pontual por data e horário. O planejador é executado ao abrir o app, ao voltar ao primeiro plano, depois de concluir/pular/adiar uma ocorrência e sempre que um plano ou permissão mudar. A renovação da janela não depende de execução periódica em segundo plano.

`planNotifications(occurrences, platformState, now)` retorna notificações a criar, identificadores a cancelar, ocorrências não agendadas, motivo de omissão e próxima reconciliação. `platformState` inclui a permissão atual, as solicitações pendentes observadas no sistema operacional e o orçamento restante. A mesma `occurrence_id`/`occurrence_key` não pode produzir duas solicitações ativas. O conteúdo `data` da notificação leva o ID da ocorrência para permitir reconciliação após encerramento inesperado do processo.

### 10.3 Orçamento e política determinística de reserva

Adotar orçamento interno fixo de **50 notificações pontuais pendentes** na janela móvel de 7 dias. Quando houver mais de 50 ocorrências elegíveis, aplicar esta política determinística:

1. **Medicamentos ocupam as primeiras vagas**, ordenados pela prioridade escolhida pela pessoa (`high` antes de `normal`), depois pelo horário mais próximo (`scheduled_at_utc` crescente) e por `occurrence_key` em ordem lexical como desempate estável.
2. Se houver até 50 ocorrências de Medicamentos na janela de 7 dias, **todas** são reservadas.
3. Se houver mais de 50 ocorrências de Medicamentos, agendar as 50 mais prioritárias e próximas e informar claramente na interface quais ficaram sem notificação.
4. Só depois distribuir as vagas restantes (`vagas_restantes = max(0, 50 - vagas_medicamentos)`) entre **Treino**, **Água** e **Foco**, ordenados por horário (`scheduled_at_utc` crescente), prioridade (`high` antes de `normal`), ordem fixa de módulo (`training`, `water`, `focus`) e `occurrence_key` lexical. Essa ordem não muda entre execuções.
5. A agenda interna mantém todas as ocorrências, independentemente do orçamento, e a interface informa quantos lembretes ficaram sem agendamento e até quando há cobertura. A cobertura de Água usa apenas ocorrências de Água efetivamente selecionadas pelo planejador, depois da reserva de Medicamentos e dos slots utilizados por Treino/Foco. Alertas de término de timers de Foco/descanso são candidatos transitórios separados, identificados por `focus_sessions.notification_id` e `rest_timer_sessions.notification_id`; eles não são contabilizados como lembretes recorrentes da fórmula de cobertura, mas o Gate 1 precisa validar o total de solicitações nativas simultâneas.

Nunca prometer entrega no minuto exato ou utilizar o app como único alarme de medicação crítica. Não solicitar permissão de alarme exato do Android no MVP; caso alguma versão futura a considere, deve passar por análise de política da Play Store e justificativa de finalidade. Com permissão negada ou agendamento nativo falho, a ocorrência permanece visível na agenda interna.

### 10.4 `skip`, `snooze` e resposta antecipada

- **Tomado/concluído antes do horário:** marca a ocorrência específica como concluída e cancela somente a notificação daquela `occurrence_key`.
- **Pular:** marca apenas aquela ocorrência como `skipped`, cancela sua notificação e preserva as próximas recorrências.
- **Snooze:** adiamento padrão de **15 minutos**, configurável entre 5 e 30 minutos. Cancela a solicitação atual e cria uma nova solicitação pontual vinculada à mesma `occurrence_key`. Máximo de **dois adiamentos** por ocorrência. Cada ação incrementa `snooze_count` e grava `snooze_until`; `delivery_attempt` é reservado para tentativas técnicas de agendamento/reconciliação nativa e não conta adiamentos. O horário efetivo da próxima notificação é `COALESCE(snooze_until, scheduled_at_utc)`. Depois do limite, não agenda outro snooze. A ocorrência só passa a `unanswered` se tiver `response_deadline_utc` e o prazo vencer; sem prazo, permanece pendente até ação explícita.
- O snooze não cria uma segunda ocorrência de domínio nem concede XP. O prazo original `response_deadline_utc` não é estendido por snooze; se o prazo vencer antes do novo horário, a ocorrência não recebe outro agendamento e passa ao estado operacional `unanswered` na reconciliação.
- `unanswered` significa apenas “sem resposta registrada no app”; nunca é convertido em `not_taken` ou em afirmação de que a atividade não ocorreu.

### 10.5 iOS e Android

- iOS: permissões, modo Foco, resumo de notificações e políticas do sistema podem alterar a apresentação. A resposta a uma ação pode exigir que o app seja retomado.
- Android: economia de bateria, Doze, fabricante e permissões afetam entrega. Não pedir permissão de alarme exato no MVP. [R5]
- Solicitar permissão de notificação somente depois que a pessoa configurar o primeiro lembrete e entender o benefício.
- Se a permissão estiver desativada, mostrar estado visível e oferecer link para configurações do sistema.
- Ações nas notificações são conveniência. Android e iOS terão fluxo validado separadamente; se a resposta não puder ser persistida com segurança em background, abrir o app com a ocorrência pré-selecionada.

### 10.6 Canais, privacidade e falhas

- Categoria/canal diferente para cada tipo de lembrete, quando suportado.
- Medicamentos mostram conteúdo genérico na tela bloqueada por padrão.
- Não gravar dados sensíveis em logs de notificação.
- Se o agendamento falhar, manter a ocorrência e exibir erro recuperável.
- Não depender de tarefa de fundo periódica para manter a agenda correta; o sistema pode adiar ou não executar tarefas de fundo.

### 10.7 Timers

Descanso e foco persistem `started_at`, `ends_at`, estado e pausas. O JavaScript não precisa ficar rodando em segundo plano. Ao reabrir, o contador é recalculado. Para foco vencido, aplicar a confirmação manual descrita em 4.6; para descanso, exibir zero e estado concluído. A notificação de conclusão é uma conveniência, não a fonte da verdade.

---

## 11. Privacidade, LGPD e segurança

### 11.1 Princípio de minimização

O MVP não envia perfil, treino, alimentação, ciclo, medicamentos ou registros para servidor. Não instalar SDK de publicidade, analytics comportamental ou crash reporting que capture dados de saúde. Logs técnicos não devem conter nome de medicamento, dose, sintoma, alimento, peso ou texto livre.

Local-first reduz exposição, mas não elimina a necessidade de definir responsabilidades, transparência e direitos previstos na LGPD. Dados referentes à saúde são dados pessoais sensíveis; o art. 11 prevê hipóteses específicas de tratamento, incluindo consentimento específico e destacado quando essa for a base aplicável. Não declarar que todo tratamento depende sempre de consentimento sem análise jurídica da finalidade e da base correta. [R15]

### 11.2 Consentimentos separados

- O registro do ciclo começa desativado.
- O módulo de medicamentos é iniciado pela pessoa e explica o conteúdo armazenado.
- Dados opcionais não são condição para usar treino, foco ou água.
- Cada finalidade tem explicação, ação de ativar/desativar e exclusão própria.
- Registrar em `consent_records` a versão do texto e a data da escolha sempre que o tratamento usar consentimento (`cycle`, `medication`, `lockscreen_details`); permitir revogação a qualquer momento.

### 11.3 Criptografia local e inicialização do banco

- Ativar `useSQLCipher` no config plugin do `expo-sqlite` para iOS e Android e reconstruir os development builds.
- Gerar chave aleatória criptograficamente segura no primeiro uso e guardá-la no `expo-secure-store`; nunca armazenar a chave em AsyncStorage, SQLite, logs ou configuração.
- No iOS, usar `WHEN_UNLOCKED_THIS_DEVICE_ONLY` como acessibilidade da chave: fica disponível com o aparelho desbloqueado e não migra para outro aparelho. Não usar `AFTER_FIRST_UNLOCK_THIS_DEVICE_ONLY` como padrão novo porque a documentação atual do Expo o marca como obsoleto. Essa escolha deve ser testada em aparelho real.
- No Android, SecureStore usa armazenamento protegido pelo Android Keystore. A configuração de backup deve excluir seus arquivos de preferências, pois os dados protegidos não podem ser recuperados depois de reinstalação/transferência sem a chave do Keystore. [R3][R10]

**Ordem obrigatória de inicialização:**

0. Antes de abrir o banco, consultar o SecureStore e verificar por metadados se existem o arquivo DB ou seus sidecars (`-wal`, `-shm`) no diretório canônico de `expo-sqlite` (o mesmo usado pelo `openDatabaseAsync`). O nome e o caminho são centralizados em `security/databaseGuard.ts`; nenhum módulo monta caminho por conta própria. Se DB/sidecar existe e a chave está ausente, bloquear e tratar como dessincronização; não abrir o banco pelo fluxo normal. Se não existe DB/sidecar e não existe chave, classificar como primeira execução. Se a chave existe mas não há DB/sidecar, classificar como chave órfã e exigir confirmação/rotação antes de criar um banco novo.
1. Abrir a conexão SQLite alvo somente quando o estado anterior permitir. Nenhuma migration, consulta ao schema ou leitura de tabela pode ocorrer.
2. Consultar `PRAGMA cipher_version`. Se o resultado estiver vazio, interromper a inicialização protegida. Se for uma primeira execução, remover o arquivo vazio criado pela tentativa, não criar/guardar chave e bloquear o uso protegido.
3. Recuperar a chave existente do SecureStore ou, em primeira execução validada, gerar e persistir uma chave aleatória criptograficamente segura. Aplicar `PRAGMA key` imediatamente, antes de qualquer leitura do schema ou migration. Não interpolar texto arbitrário: usar formato/escaping validado para a chave binária.
4. Aplicar `PRAGMA foreign_keys = ON` na conexão e consultar `PRAGMA foreign_keys` para confirmar retorno `1`. Essa configuração precisa ocorrer antes de qualquer transação.
5. Aplicar `PRAGMA journal_mode = WAL` e verificar que o retorno é `wal`.
6. Ler uma tabela de metadados/schema somente depois de chave, SQLCipher, FKs e WAL validados.
7. Conferir a versão e executar migrations versionadas na mesma conexão. A migration runner e o ORM não podem abrir uma conexão paralela sem repetir integralmente a inicialização.

Em primeira execução, se o salvamento da chave no SecureStore falhar, fechar a conexão, remover o banco vazio recém-criado e interromper a inicialização. Nunca deixar um DB sem chave funcional. A chave local é aleatória, 256 bits, sem derivação por senha; a frase-senha do backup é uma credencial separada.

A sequência segue a orientação vigente do Expo: verificar `cipher_version` primeiro e aplicar `key` logo depois, antes de qualquer acesso ao schema. [R2]

**Todas as conexões precisam passar pelo mesmo inicializador.** A conexão principal é única no MVP. Não usar um caminho que abra uma segunda conexão e presuma que ela herdará `PRAGMA key` ou `PRAGMA foreign_keys`. Em particular, `withExclusiveTransactionAsync()` abre outra conexão e não herda `foreign_keys`; o uso fica proibido no MVP até que um adaptador nativo inicialize explicitamente a chave e valide as FKs nessa conexão. As gravações usam a conexão principal, transação assíncrona e fila global de escrita. [R21]

**Matriz de divergência banco/chave:**

- Banco existe + chave existe: abrir e validar; se falhar, não apagar.
- Banco não existe + chave não existe: primeira inicialização; gerar chave e banco.
- Banco existe (incluindo WAL/SHM) + chave ausente: estado dessincronizado; bloquear escrita, explicar a situação e oferecer importação de backup ou apagar o banco órfão após confirmação explícita.
- Banco ausente + chave existe: chave órfã (possível após reinstalação iOS); confirmar início limpo, rotacionar chave e criar banco novo.
- `cipher_version` ausente: build inválido para dados protegidos; bloquear uso dos módulos com persistência protegida e orientar atualização/reinstalação. Nunca fazer fallback silencioso para SQLite sem criptografia.
- Banco ilegível/corrompido com chave presente: preservar o arquivo e oferecer restauração de backup ou exclusão confirmada; não sobrescrever automaticamente.

Não existe recuperação da chave do aparelho perdido. O único caminho de portabilidade é a cópia de segurança manual criptografada descrita abaixo. O aplicativo deve explicar isso antes da primeira gravação de dados.

### 11.4 Exclusão de backup automático e troca de aparelho

**Android:** definir `android:allowBackup="false"` como defesa adicional e, independentemente disso, gerar regras explícitas de exclusão para `cloud-backup` e `device-transfer` em `dataExtractionRules` (Android 12+) e `fullBackupContent` (Android 11 e anteriores). Excluir os domínios `database`, `file`, `root`, `device_database`, `device_file`, `device_root` e as preferências `SecureStore`, cobrindo DB, WAL, SHM, chave e arquivos privados. A documentação do Android alerta que, em dispositivos de alguns fabricantes com Android 12+, `allowBackup=false` pode desativar cloud backup, mas não necessariamente transferência D2D; portanto, a exclusão explícita por modalidade é obrigatória. Configurar `expo-secure-store` com `configureAndroidBackup: false` porque as regras próprias serão administradas pelo projeto. Inspecionar Manifest e XMLs finais no APK/AAB e testar backup cloud e transferência D2D em aparelhos reais. [R3][R10][R21]

**iOS:** guardar o banco e seus arquivos auxiliares em diretório próprio dentro de `Library/Application Support`. Um config plugin nativo aplica `isExcludedFromBackup = true` ao diretório que contém o banco e reaplica a flag sempre que o diretório/arquivo for recriado ou substituído; SQLite WAL/SHM ficam nesse mesmo diretório. A flag instrui o sistema a excluir o item, mas precisa ser verificada em aparelho e build reais. Não armazenar dados de saúde no iCloud nem alegar que a exclusão foi comprovada apenas por inspeção do código. [R16][R18]

**Comportamento de troca de aparelho:** a chave do dispositivo não é exportada nem recuperada. O novo aparelho começa vazio e recebe dados apenas pela importação do backup manual protegido. Se o sistema restaurar um banco sem a chave correspondente, o app detecta a divergência e oferece importar um backup ou reiniciar de forma limpa, após consentimento. Nunca criar uma chave nova e tentar abrir/escrever sobre um banco existente.

### 11.5 Backup, exportação, importação e exclusão

**Backup restaurável:** exportar um arquivo JSON versionado com envelope criptográfico. A senha/frase do backup é informada pela pessoa e **nunca pode ser a mesma coisa que a chave local do SQLCipher** no `SecureStore`; são duas proteções independentes. Se a frase-senha for esquecida, não há recuperação.

**Parâmetros criptográficos congelados do envelope:**

| Componente | Especificação obrigatória |
|---|---|
| KDF principal | Argon2id |
| Parâmetros iniciais da KDF | Memória ≥ 19 MiB (`19456 KiB`), `2` iterações, paralelismo `1` |
| Fallback aprovado de KDF (Gate 1) | `PBKDF2-HMAC-SHA256` nativo auditado, mínimo de `600.000` iterações |
| Salt | Aleatório criptograficamente seguro, mínimo de `16` bytes |
| Chave derivada | `256` bits (`32` bytes) |
| Cifra autenticada | `AES-256-GCM` |
| Nonce | `12` bytes aleatórios, obrigatoriamente novo em cada exportação |
| Tag de autenticação | `16` bytes |
| Metadados (AAD) | `backup_format_version`, `schema_version`, `app_version`, `created_at`, `kdf`, `kdf_params`, `salt`, `nonce` autenticados como AAD |

O Gate 1 deverá testar o desempenho em aparelhos de entrada, sem reduzir os parâmetros abaixo dos mínimos definidos acima.

**Formato serializado do envelope (v1):** objeto JSON UTF-8 com `format = "rotina-saudavel-backup"`, `backup_format_version`, `schema_version`, `app_version`, `created_at`, `kdf`, `kdf_params`, `salt`, `nonce`, `ciphertext` e `tag`. Campos binários são Base64URL sem padding. O cabeçalho composto pelos campos `format`, `backup_format_version`, `schema_version`, `app_version`, `created_at`, `kdf`, `kdf_params`, `salt` e `nonce` é serializado em JSON canônico (RFC 8785) e usado integralmente como AAD; a mesma serialização é reconstruída na importação. `ciphertext` e `tag` são produzidos separadamente por AES-GCM. A senha é normalizada em Unicode NFC, não é aparada nem alterada silenciosamente, e a interface recomenda uma frase-senha exclusiva com pelo menos 12 caracteres. Não há recuperação de senha.

O importador valida tamanho máximo do arquivo, versão, algoritmo permitido e limites dos parâmetros de KDF **antes** de executar a derivação, para impedir cabeçalhos adulterados que provoquem consumo ilimitado de CPU/memória. Não aceita parâmetros inferiores ao piso congelado, algoritmo desconhecido ou fallback silencioso. O fallback PBKDF2-HMAC-SHA256 é uma decisão de compatibilidade do projeto; a referência OWASP de 600.000 iterações aparece no contexto FIPS-140, portanto o projeto não deve afirmar que isso equivale à resistência de memória do Argon2id nem declarar conformidade FIPS. [R19]

A exportação inclui registros de domínio, snapshots, regras, consentimentos, histórico factual, ledger e estado histórico das ocorrências. Não inclui chave SQLCipher, IDs nativos de notificação, permissões do sistema, tokens ou arquivos temporários. Na importação, IDs de ocorrência são preservados para manter FKs históricas, os identificadores nativos são zerados e a janela futura é reconciliada novamente; snoozes expirados são limpos sem criar fatos. O arquivo restaurado substitui o conjunto inteiro, nunca faz merge.


**Importação JSON:** faz parte do MVP. Suportar o formato atual e versões anteriores explicitamente migráveis; rejeitar formato/schema futuro desconhecido, arquivo corrompido, falha de autenticação (tag/AAD) ou senha incorreta sem alterar o banco atual. O MVP não faz merge: a restauração substitui todo o conjunto de dados locais depois de confirmação clara. Antes da substituição, oferecer criar um backup protegido do estado atual.

Fluxo de restauração:

1. Selecionar arquivo e solicitar frase-senha.
2. Validar envelope, autenticar AAD/tag e decifrar; validar tamanho, versão, estrutura, IDs, FKs e consistência de relações antes de tocar no banco ativo.
3. Aplicar migrações de formato antigas para o schema atual em memória ou em arquivo temporário protegido; não escrever conteúdo decifrado em cache comum.
4. Iniciar transação de substituição (`BEGIN IMMEDIATE`), substituir os dados e confirmar; qualquer erro faz rollback integral.
5. Após commit, reconstruir projeções e ocorrências futuras, cancelar notificações antigas e replanejar a janela de sete dias.
6. Limpar dados temporários em sucesso, falha ou cancelamento. Preferir manter o payload decifrado em memória; se um arquivo temporário for inevitável, ele deve ficar protegido, ter acesso restrito e ser removido em todos os caminhos de saída.

**Exportação CSV:** disponível por módulo para análise pessoal, mas não serve para restauração e não é criptografada automaticamente. Antes de compartilhar, mostrar aviso explícito de que o arquivo pode conter dados sensíveis e que o destino escolhido é um serviço/terceiro fora do controle do app.

**Arquivos temporários:** o backup compartilhado deve ser cifrado antes de sair do processo. Remover cópias temporárias após conclusão/cancelamento do compartilhamento e limpar resíduos na próxima inicialização. Não manter JSON pessoal decifrado em cache, downloads ou logs.

**Exclusão total:** cancelar notificações, fechar conexão do banco, remover DB/WAL/SHM e arquivos auxiliares, apagar chave do SecureStore e preferências locais e limpar arquivos temporários. Exclusão por módulo remove também snapshots/eventos e entradas do `xp_ledger` associadas na mesma transação, sem deixar cópias sensíveis no histórico genérico. Após exclusão total, uma inicialização cria novo banco e nova chave.

### 11.6 Política de privacidade, lojas e privacidade visual

Antes de publicar, preparar política de privacidade pública, identificação do controlador, contato, finalidades, categorias de dados, base legal, retenção, direitos, segurança, operadores e transferências, quando existirem. Preencher as declarações de privacidade e saúde das lojas com base no comportamento real do binário. A Apple exige precisão nas informações e restringe o uso de dados de saúde; suas diretrizes também proíbem armazenar informações pessoais de saúde no iCloud. [R16]

Bloqueio biométrico/PIN do app fica fora do MVP. A ocultação/borramento da prévia no App Switcher também fica fora do MVP e entra no Gate 6 (hardening). No iOS com ciclo de vida baseado em cenas, o overlay deve ser aplicado antes da captura de snapshot pelo sistema, usando o ciclo de vida de `UIScene`/`sceneWillResignActive` ou mecanismo nativo equivalente; não depender somente de efeito JavaScript disparado depois que o app já foi para background. O estado do overlay deve ser removido ao retornar ao primeiro plano. No Android, validar a prévia em Recentes em diferentes fabricantes. [R22]

### 11.7 Limite regulatório

A RDC 657/2022 exclui software de bem-estar, mas define SaMD pela finalidade médica pretendida. Não é o texto “não substitui médico” que decide a classificação: são a finalidade, as funções e as alegações reais do produto. Qualquer adição de cálculo de dose, diagnóstico, prevenção, tratamento ou monitoramento clínico deverá bloquear o lançamento até avaliação regulatória especializada. [R14]

---

## 12. Estrutura de código e responsabilidades

```text
src/
  core/
    recurrence.ts
    timezone.ts
    notificationPlanner.ts
    progression.ts
    volume.ts
    focusTime.ts
    xp.ts
  db/
    schema/
    migrations/
    connection.ts
    seed/
  modules/
    training/
      service.ts
      repo.ts
      types.ts
    water/
    diet/
    medication/
    focus/
    cycle/
  timeline/
    service.ts
    queries.ts
  scheduling/
    notificationAdapter.ts
    reconciliation.ts
    taskDefinitions.ts
  gamification/
    rules.ts
    ledger.ts
  security/
    keyManagement.ts
    databaseGuard.ts
    export.ts
    import.ts
    erase.ts
```

### Responsabilidades

- `core/`: lógica determinística, sem React, Expo ou banco.
- `repo.ts`: consultas e persistência parametrizadas.
- `service.ts`: transações que coordenam regra, repositório, ocorrência e evento.
- `timeline/`: consulta combinada, sem ser dona dos dados de domínio.
- `notificationAdapter.ts`: única dependência de `expo-notifications`.
- `security/`: chave, verificação de criptografia, exportação, importação e exclusão.

Não adicionar interface de repositório abstrata sem segunda implementação. Não espalhar acesso ao SQLite pelas telas. Não permitir que componentes criem notificações diretamente.

---

## 13. Testes e critérios de aceite

### 13.1 Unitários

Usar `jest-expo` e Testing Library para:

- progressão de carga e cálculo de volume informado;
- XP, limiares de nível, `reward_key`, teto diário de 60 min por atividade no Foco e estorno (`reversal`) sem duplicidade ao recriar sessão;
- cálculo proporcional nutricional inteiro (*half-up*) para energia e macronutrientes;
- recorrências diárias, semanais, por N dias e expansão inclusiva da janela de água (validando bloqueio de cruzamento de meia-noite);
- fusos, horários inexistentes/repetidos, ano bissexto e mudança de data;
- cálculo de tempo de foco e pausas;
- reserva determinística de medicamentos antes de distribuir vagas restantes e fórmula de cobertura de água;
- regras de estados de ocorrência e registro.

### 13.2 Propriedades invariantes

- nenhuma ocorrência duplicada para o mesmo plano e chave;
- `schedule_occurrences.module_type` sempre corresponde ao `recurrence_plans.module_type`;
- nenhuma ocorrência `scheduled` de Treino excede uma por vez;
- cada `occurrence_id` permite no máximo um registro factual por fluxo de resposta;
- concluir um treino avança a fila exatamente uma vez;
- pular conscientemente avança exatamente uma vez;
- ausência de registro não vira `not_taken`;
- uma notificação repetida nunca gera dois registros;
- uma mesma `reward_key` nunca gera dois lançamentos `award`;
- cada award admite no máximo um reversal integral e nenhum reversal pode ter valor ou origem incompatível;
- soma de XP líquido (`award` + `reversal`) de Foco por atividade em uma `local_date` nunca ultrapassa 12 XP (60 min);
- o número de solicitações planejadas não ultrapassa 50, e medicamentos têm prioridade absoluta de reserva até 50;
- ocorrências que não receberam notificação continuam no banco;
- soma de duração válida de foco nunca é negativa;
- no máximo uma sessão de Foco fica `active`/`paused`; no máximo uma pausa fica aberta por sessão;
- nenhuma regra de hidratação aumenta dose para compensar atraso.

### 13.3 Banco e segurança

- instalação limpa e upgrade a partir de cada versão suportada;
- migration interrompida/retomada;
- transação parcial revertida;
- `cipher_version` presente no build de produção;
- arquivo de banco não legível como SQLite em texto claro;
- chave não aparece em logs nem configuração;
- exclusão total remove banco, arquivos auxiliares e chave;
- exportação e importação com Argon2id (ou fallback PBKDF2 ≥ 600k) + AES-256-GCM + AAD produzem estado consistente e rejeitam adulteração.

### 13.4 Testes reais de notificação

Executar em aparelhos físicos:

- iOS e Android, app aberto, em segundo plano e encerrado;
- permissão concedida, negada e revogada;
- aparelho reiniciado;
- modo Foco/Não Perturbe;
- economia de bateria/Doze;
- mudança de fuso e horário de verão;
- volume de ocorrências acima do orçamento (ex.: 35 medicamentos + 105 água + treino + foco);
- ação de notificação em iOS e Android;
- notificações de medicamentos com conteúdo genérico na tela bloqueada.

Não considerar “passou no simulador” suficiente para aprovar o módulo.

### 13.5 Jornadas E2E com Maestro

1. Criar divisão e concluir sessão de treino com séries.
2. Agendar água e registrar consumo; conferir histórico.
3. Criar lembrete de medicamento, marcar como tomado, atrasado e não tomado.
4. Criar foco, pausar, retomar e encerrar; conferir minutos válidos e snapshots após editar plano.
5. Registrar refeição, usar modelo e corrigir porção.
6. Ativar e apagar dados do ciclo.
7. Exportar backup cifrado, restaurar em estado limpo e apagar todos os dados.
8. Negar notificações e confirmar que a agenda continua utilizável.

### 13.6 Acessibilidade e qualidade

- VoiceOver e TalkBack nos fluxos principais;
- tamanho de fonte aumentado;
- áreas de toque adequadas;
- contraste e estados não comunicados apenas por cor;
- funcionamento com teclado quando aplicável;
- feedback visual ao salvar, erro e estado offline;
- `npx expo-doctor`, TypeScript strict e lint sem erros antes de cada gate.

---

## 14. Roadmap de implementação por gates

Os prazos abaixo são estimativas de planejamento, não garantias. Cada gate só avança com evidência de aceite.

### Gate 0 — Especificação e corte de escopo (Concluído na v2.3)

Todos os artefatos de especificação estão fechados nesta versão v2.3:
- inventário de telas e rotas (Apêndice A);
- schema SQLite definitivo com tipos, nulabilidade, `CHECK`, `UNIQUE`, FKs e índices (Apêndice B);
- política determinística das 50 notificações e fórmula de cobertura de água;
- modelo completo de `xp_ledger` com `reward_key` e estornos;
- parâmetros criptográficos do envelope de backup congelados;
- snapshots de Foco, timers de descanso, relações `occurrence_id`, política de exclusão por módulo e fórmulas inteiras de conversão nutricional.

Aceite: nenhum requisito do MVP depende de API, conta, IA, base comercial externa ou cálculo clínico. **Gate 1 autorizado para execução.**

### Gate 1 — Prova técnica dos riscos (2 semanas)

Construir um protótipo mínimo, não o aplicativo completo:
- development build iOS e Android;
- abrir SQLite seguindo a ordem de inicialização da seção 11.3, incluindo `cipher_version`, chave, FKs e WAL;
- comprovar que todas as conexões/transações usam a mesma configuração SQLCipher;
- testar estados de banco/chave dessincronizados;
- comprovar biblioteca mantida para Argon2id (`19 MiB`, `2` iterações, paralelismo `1`) + AES-256-GCM em aparelhos de entrada (ou validar o fallback aprovado PBKDF2-HMAC-SHA256 ≥ 600.000 iterações + AES-256-GCM);
- testar exclusão Android cloud/device-transfer e exclusão do diretório SQLite de backup iOS;
- executar migrations Drizzle geradas a partir do schema do Apêndice B após a proteção do banco;
- agendar/cancelar notificações pontuais, testar skip e snooze de ocorrência única;
- testar ação na notificação e registrar diferença entre iOS/Android;
- testar timers após encerramento e a confirmação de sessão vencida.

Aceite: evidências em aparelhos reais, inspeção de Manifest/Info.plist e config plugins, captura dos testes e decisão documentada sobre Drizzle e KDF. Validar também que a conexão transacional mantém SQLCipher e FKs; `withExclusiveTransactionAsync()` não pode ser usado presumindo herança de `foreign_keys`; validar reconciliação do ID nativo por `occurrence_id` após crash/reabertura. Se SQLCipher não estiver ativo em algum build, se houver caminho de conexão sem chave ou se DB/chave puderem ser restaurados separadamente sem detecção, Gate 1 falha.

### Gate 2 — Fundação do produto (2–3 semanas)

- navegação (5 abas + onboarding) e design system mínimo;
- banco e migrations;
- perfil/preferências e `consent_records`;
- planos recorrentes e ocorrências;
- eventos factuais e timeline;
- motor de notificações com reserva determinística e reconciliação;
- exportação JSON cifrada e importação/restauração versionada com substituição transacional;
- exclusão total e por módulo.

Aceite: timeline não duplica ocorrências; importação inválida não altera os dados atuais; restauração válida substitui o conjunto inteiro sem estado parcial; nenhuma função depende de rede.

### Gate 3 — Treino e Foco (3–4 semanas)

- catálogo curado;
- criação de divisão;
- fila progressiva;
- sessão, séries, histórico e descanso;
- plano de foco com `revision`, snapshots de sessão, timer, pausas e totais.

Aceite: jornadas principais funcionam offline e timers sobrevivem ao fechamento do app.

### Gate 4 — Água e Medicamentos (2–3 semanas)

- janela diária inclusiva de lembretes de água com indicador de cobertura no orçamento de 50 notificações;
- registro manual e ações compatíveis por plataforma;
- cadastro e recorrência de medicamentos com reserva prioritária na janela de 7 dias;
- status de tomada;
- conteúdo privado da notificação;
- estados de permissão e falha.

Aceite: nenhuma dose ou quantidade é recomendada pelo app; ações não duplicam registro; lembretes de água não expulsam medicamentos da janela.

### Gate 5 — Dieta, Ciclo e Gamificação (3–4 semanas)

- alimentos manuais com porção-base, unidade e snapshots;
- refeições-modelo (`meal_templates` + `meal_template_items`), edição de quantidade e recálculo inteiro proporcional pelo snapshot;
- metas manuais opcionais (`diet_goals`) e peso opcional (`weight_logs`);
- registro menstrual opcional;
- XP seguro com `reward_key`, estorno (`reversal`) e teto diário de Foco;
- marcos cosméticos determinísticos.

Aceite: sem cálculo de TDEE, déficit, água individualizada, previsão menstrual ou XP por adesão medicamentosa.

### Gate 6 — Beta, hardening e publicação (3–4 semanas)

- E2E e testes de plataforma;
- restauração completa incluindo tabelas de todos os módulos e migrações de backup suportadas;
- teste de fila de Treino com A atrasado e B/C reprojetados;
- snapshots após edição/arquivamento de catálogos e planos de foco;
- teste de foco vencido e limite diário de XP com estorno;
- ocultação/borramento no alternador de apps para telas sensíveis no Gate 6;
- revisão de acessibilidade;
- política de privacidade e documentos das lojas;
- auditoria de dependências e logs;
- beta com grupo pequeno;
- correção de falhas;
- submissão às lojas.

Aceite: lista de release assinada, sem bug crítico aberto e com todas as limitações comunicadas.

**Estimativa consolidada:** os gates somam 15–20 semanas de execução-base. Reservar 3–4 semanas adicionais como buffer para integração entre plataformas, revisão das lojas, correções em aparelhos reais e regressões de release, totalizando 18–24 semanas focadas.

---

## 15. Riscos e respostas obrigatórias

| Risco | Consequência | Resposta definida |
|---|---|---|
| Notificação não entregue | Pessoa perde lembrete | Comunicar melhor esforço; manter agenda interna; não vender como alarme médico |
| Ação de notificação difere por plataforma | Fluxo inconsistente | Android pode tratar ação em background; iOS abre app; testes reais |
| Janela de água estoura teto de 50 notificações | Expulsa outros lembretes ou reduz cobertura | Reservar medicamentos primeiro; distribuir vagas restantes cronologicamente; exibir fórmula de cobertura em `WaterSettings` |
| SQLCipher não compilado | Dados ficam sem criptografia | Verificar `cipher_version` antes de aplicar chave; bloquear build protegido se ausente |
| Argon2id instável ou lento em Hermes/RN | Bloqueia backup protegido no Gate 1 | Fallback aprovado para PBKDF2-HMAC-SHA256 nativo (≥ 600k iterações) + AES-256-GCM + AAD |
| Banco e chave dessincronizados | Dados inacessíveis ou risco de sobrescrita | Matriz de estados; nunca gerar chave sobre DB existente; importação ou reset confirmado |
| Backup do SO restaura apenas parte do estado | DB sem chave ou chave sem DB | Desabilitar backup, adicionar exclusões explícitas cloud/D2D, detectar divergência e usar backup manual cifrado |
| Catálogo ou plano editado altera o diário | Histórico nutricional/treino/foco/medicação incorreto | Snapshots imutáveis (incluindo `focus_sessions`) e `archived_at` em catálogos usados |
| Duplicação de XP por exclusão e recriação | Farm de XP ou FK quebrada | `xp_ledger` com `reward_key` único, `entry_type` (`award`/`reversal`) e `ON DELETE RESTRICT` em `activity_events` |
| Fila de Treino pré-gera sessões futuras | Ocorrências fantasmas após atraso | Uma única ocorrência ativa; reprojetar a mesma chave da fila |
| Timer de foco fica aberto além do alvo | Tempo/XP inflados | Exigir confirmação de término após `target_ends_at`; limitar XP ao alvo e ao teto diário |
| Notificação recorrente não pode ser pulada isoladamente | Lembrete toca após tomada/snooze | Notificações pontuais por ocorrência; cancelar e reagendar pela chave |
| Fuso/horário de verão | Lembrete deslocado ou duplicado | Guardar regra local + IANA; política DST; teste automatizado |
| Mistura de agenda e histórico | XP duplicado e timeline incorreta | `recurrence_plans` como entidade comum de agendamento separada de `activity_events` |
| Alvo nutricional inadequado | Risco de comportamento nocivo | Nenhuma recomendação automática no MVP |
| Meta hídrica inadequada | Excesso ou insuficiência | Meta manual; sem fórmula por peso ou compensação |
| Usuário interpreta lembrete como prescrição | Risco com medicamentos | Texto genérico, disclaimer contextual, sem dose calculada |
| Banco externo sem licença clara | Problema jurídico de redistribuição | Seeds próprios; licença revisada antes de importação |
| Escopo cresce | MVP atrasa e quebra | Gate e lista explícita de fora do MVP |
| Perda do aparelho | Perda de histórico | Aviso, exportação manual e sem promessa de recuperação automática |
| XP incentiva excesso | Uso prejudicial | Recompensas restritas a treino/foco; sem penalidade por pausa |

---

## 16. Critérios globais de pronto

O MVP só pode ser considerado pronto quando:

- [ ] Quatro áreas funcionais estão utilizáveis: Treino, Saúde (Água, Dieta e Medicamentos) e Foco, com Hoje e Perfil compartilhados.
- [ ] A navegação principal possui exatamente cinco abas: Hoje, Treino, Saúde, Foco e Perfil.
- [ ] O onboarding bloqueia o acesso quando a pessoa não confirma 18+.
- [ ] Todas as funções principais operam offline.
- [ ] Não existe login obrigatório nem API obrigatória.
- [ ] SQLite está criptografado nos builds iOS e Android e a aplicação valida isso.
- [ ] Chaves ficam no SecureStore e nunca em código/configuração/log.
- [ ] Agendamentos são reconciliáveis, idempotentes e não misturam planos com fatos. Toda ocorrência gerada por plano tem FK real; registros derivados guardam `occurrence_id`.
- [ ] Permissão negada não bloqueia uso do aplicativo.
- [ ] Limitações de notificações e diferenças de plataforma estão documentadas.
- [ ] Não há cálculo automático de TDEE, déficit, meta clínica de água ou dose.
- [ ] Ciclo menstrual não gera previsão nem recomendação de treino.
- [ ] Medicamentos não geram XP e não sugerem compensar dose.
- [ ] XP não premia excesso de água, restrição, recordes ou ausência de pausas.
- [ ] Backup JSON cifrado (Argon2id/PBKDF2 fallback + AES-256-GCM + AAD) pode ser importado com validação e substituição atômica.
- [ ] Troca de aparelho/perda de chave apresenta recuperação por backup ou reinicialização confirmada, sem recuperação fictícia.
- [ ] Exportação CSV avisa sobre arquivo em texto claro; temporários são removidos.
- [ ] Exportação, importação e exclusão total foram testadas.
- [ ] Catálogos arquivados e snapshots (incluindo `focus_sessions`) preservam o histórico. Timers de descanso têm persistência própria.
- [ ] Fila de Treino mantém apenas a próxima ocorrência ativa e o ponteiro da próxima sessão está persistido em `training_queue_state`.
- [ ] Snooze e skip afetam apenas a ocorrência correspondente.
- [ ] Medicamentos têm reserva prioritária no teto de 50 notificações; água exibe cobertura em dias.
- [ ] `xp_ledger` usa `reward_key` e estornos (`reversal`) integrais, com no máximo um estorno por award, respeitando o teto de 60 min/atividade/dia no Foco.
- [ ] Exclusão por módulo e exclusão total foram testadas como transações filho-antes-do-pai, sem FK órfã.
- [ ] A prévia do App Switcher está planejada para Gate 6 e não é condição de aceite do MVP.
- [ ] Não há SDK de publicidade ou analytics de saúde.
- [ ] Política de privacidade e declarações das lojas correspondem ao binário.
- [ ] E2E foi executado em aparelhos reais iOS e Android.

---

## 17. Orientação para implementação com um agente de código

Este documento é a especificação de referência do MVP. O agente de código deve trabalhar por gates, não gerar o aplicativo inteiro de uma vez.

Regras para cada tarefa:

1. Ler o gate atual e os critérios de aceite antes de editar.
2. Implementar somente o escopo daquele gate.
3. Não introduzir API, login, analytics, IA, bibliotecas externas de alimentos ou sincronização sem decisão explícita.
4. Não alterar regras de saúde, segurança ou gamificação sem explicar impacto e pedir revisão.
5. Criar migrations novas seguindo o DDL do Apêndice B; nunca editar migrations já usadas por builds distribuídos.
6. Incluir testes para toda regra de domínio alterada.
7. Executar TypeScript, lint, testes unitários e jornadas relevantes.
8. Entregar resumo de arquivos alterados, decisões tomadas, comandos executados, resultados e riscos restantes.
9. Parar no fim do gate e apresentar evidências antes de iniciar o próximo.
10. Não declarar uma função como concluída quando foi testada apenas em Expo Go ou somente em simulador.
11. Não substituir valores fixados, parâmetros criptográficos, política de notificações, regras de XP ou schema por “melhoria” local sem registrar uma proposta de decisão separada.
12. Toda operação que envolva plano, ocorrência, fato, evento e XP deve declarar sua transação, chaves idempotentes e política de rollback.
13. Antes de fechar um gate, gerar relatório com testes, aparelhos/versões, limitações conhecidas e evidências reproduzíveis.

### Próximo trabalho autorizado

O **Gate 0** está fechado com esta especificação v2.3. O próximo trabalho autorizado é executar exclusivamente o **Gate 1 — Prova técnica dos riscos**. Não construir telas completas nem iniciar os quatro módulos antes de comprovar SQLCipher, backup/chave, KDF (Argon2id ou fallback PBKDF2), migrations, notificações pontuais, ações e timers nos builds de desenvolvimento.

---

## 18. Registro das decisões fechadas

| ID | Decisão | Estado |
|---|---|---|
| D-01 a D-42 | Decisões consolidadas das versões 2.0, 2.1 e 2.2 (público 18+, stack Expo/SQLCipher/SecureStore, separação agenda/fatos, fila de Treino, snapshots, notificações pontuais 7 dias/50 slots, snooze 15 min máx. 2x, 5 abas, sem TDEE/hidratação clínica/previsão menstrual/gacha/sync) | Fechada |
| D-43 | Fallback de KDF no Gate 1: PBKDF2-HMAC-SHA256 nativo/auditado, mínimo de 600.000 iterações, + AES-256-GCM; decisão de compatibilidade do produto, sem alegação FIPS nem equivalência com Argon2id | Fechada |
| D-44 | Bloqueio biométrico/PIN e proteção de App Switcher fora do MVP; proteção visual no Gate 6 | Fechada |
| D-45 | Orçamento interno de 50 notificações pontuais em 7 dias: Medicamentos primeiro; vagas restantes entre Treino, Água e Foco por ordenação determinística | Fechada |
| D-46 | `xp_ledger` append-only, `reward_key` estável, `award`/`reversal`, estorno integral no máximo uma vez por award e `ON DELETE RESTRICT` em `activity_events` | Fechada |
| D-47 | `recurrence_plans` entidade comum; módulos proprietários apontam por FK única; triggers validam correspondência de `module_type` | Fechada |
| D-48 | Janela de Água inclusiva; ocorrência no fim apenas se o horário final coincidir com um passo; sem cruzar meia-noite; cobertura usa notificações de Água efetivamente selecionadas | Fechada |
| D-49 | Envelope v1: Argon2id (19 MiB, 2 iterações, paralelismo 1) ou fallback PBKDF2-HMAC-SHA256 (≥ 600.000), salt ≥ 16 B, chave derivada 256 bits, AES-256-GCM, nonce 12 B, tag 16 B, cabeçalho canônico como AAD, senha independente do SQLCipher | Fechada |
| D-50 | `focus_sessions` guarda snapshots de atividade, duração-alvo e revisão no início; alvo usa o campo canônico `target_ends_at` | Fechada |
| D-51 | Conversão nutricional usa aritmética inteira proporcional half-up; totais canônicos inteiros e arredondamento apenas na apresentação | Fechada |
| D-52 | Estado da fila circular persistido em `training_queue_state`; somente uma ocorrência futura de Treino em estado `scheduled`; avançar ponteiro e fechar ocorrência na mesma transação | Fechada |
| D-53 | Registros originados de ocorrência guardam FK `occurrence_id`; resposta repetida é bloqueada por índice único parcial e validação de serviço | Fechada |
| D-54 | `water_settings` não duplica janela/intervalo; `recurrence_plans` é fonte única de verdade dos horários | Fechada |
| D-55 | Apenas uma sessão de Foco ativa/pausada por vez; pausas persistidas e sem sobreposição; timers de descanso têm tabela própria | Fechada |
| D-56 | Foco: XP por blocos completos de 5 minutos acumulados por atividade/dia; teto 12 XP; duração elegível por sessão limitada ao snapshot da duração-alvo | Fechada |
| D-57 | Política de fuso por plano: `device_local` ou `fixed_zone`; DST inexistente avança para primeiro minuto válido; horário repetido usa primeira ocorrência | Fechada |
| D-58 | App Switcher blur no Gate 6, não no MVP; iOS aplica overlay antes do snapshot de background por ciclo de vida de cenas | Fechada |
| D-59 | Exclusão por módulo é transacional, filho-antes-do-pai; ledger/eventos removidos apenas no fluxo de exclusão de dados, após limpeza referencial | Fechada |
| D-60 | 50 slots é orçamento interno do produto, não limite nativo universal de iOS/Android | Fechada |
| D-61 | `withExclusiveTransactionAsync()` proibido no MVP sem inicialização explícita de nova conexão; transações comuns usam conexão SQLCipher configurada, fila global e FKs ligadas antes da transação | Fechada |
| D-62 | Backup exclui IDs de notificação e permissões do SO; restauração preserva IDs internos, limpa IDs nativos e reconcilia janela futura | Fechada |

## 19. Referências e fontes verificadas

Fontes técnicas e científicas conferidas em 15/12/2026. Versões de SDK e bibliotecas devem ser reconfirmadas no Gate 1, antes de instalar dependências. Links de documentação `latest` podem mudar sem aviso; o lockfile do projeto registra a versão efetivamente validada.

**[R1]** Expo — Notifications, documentação vigente. https://docs.expo.dev/versions/latest/sdk/notifications/  
**[R2]** Expo — SQLite e SQLCipher, documentação vigente. https://docs.expo.dev/versions/latest/sdk/sqlite/  
**[R3]** Expo — SecureStore, documentação vigente. https://docs.expo.dev/versions/latest/sdk/securestore/  
**[R4]** Expo Router e Drizzle Expo SQLite. https://docs.expo.dev/versions/latest/sdk/router/ e https://orm.drizzle.team/docs/get-started/expo-new  
**[R5]** Android Developers — Exact alarms / Android 14+. https://developer.android.com/about/versions/14/changes/schedule-exact-alarms  
**[R6]** Apple Developer — User Notifications. https://developer.apple.com/documentation/usernotifications  
**[R7]** Mifflin et al. (1990). A new predictive equation for resting energy expenditure in healthy individuals. *AJCN*. https://doi.org/10.1093/ajcn/51.2.241  
**[R8]** EFSA (2010). Dietary Reference Values for water. https://doi.org/10.2903/j.efsa.2010.1459  
**[R9]** Madden, Mulrooney e Shah (2016). Estimation of energy expenditure using prediction equations in overweight and obese adults: a systematic review. https://pubmed.ncbi.nlm.nih.gov/26923904/  
**[R10]** Android Developers — Auto Backup, incluindo regras por cloud e device transfer. https://developer.android.com/identity/data/autobackup  
**[R11]** Dhurandhar et al. (2015), revisão da regra estática de conversão energética e previsão de peso. https://pmc.ncbi.nlm.nih.gov/articles/PMC4516704/  
**[R12]** Currier et al. (2026). ACSM Position Stand: Resistance Training Prescription for Muscle Function, Hypertrophy, and Physical Performance in Healthy Adults. *Medicine & Science in Sports & Exercise*, 58(4), 851–872. https://pubmed.ncbi.nlm.nih.gov/41843416/  
**[R13]** Vollrath et al. (2026). The influence of the menstrual cycle on performance-related parameters in sport: a position statement with practical recommendations. Publicado online em 20/11/2026. https://doi.org/10.34045/SEMS/2026/23  
**[R14]** ANVISA — RDC nº 657/2022. https://anvisalegis.datalegis.net/action/ActionDatalegis.php?acao=abrirTextoAto&cod_menu=1696&cod_modulo=134&numeroAto=00000657&orgao=RDC%2FDC%2FANVISA%2FMS&pesquisa=true&seqAto=000&tipo=RDC&valorAno=2022  
**[R15]** Brasil — LGPD (Lei nº 13.709/2018), art. 11. https://www.planalto.gov.br/ccivil_03/_ato2015-2018/2018/lei/l13709.htm  
**[R16]** Apple — App Review Guidelines, seção 5.1.3. https://developer.apple.com/app-store/review/guidelines/pt/  
**[R17]** ISSN (2017). Position stand: protein and exercise. https://pubmed.ncbi.nlm.nih.gov/28642676/  
**[R18]** Apple Developer — Optimizing Your App’s Data for iCloud Backup / exclusion flag. https://developer.apple.com/documentation/foundation/optimizing-your-app-s-data-for-icloud-backup e https://developer.apple.com/documentation/foundation/urlresourcevalues/isexcludedfrombackup  
**[R19]** OWASP — Password Storage Cheat Sheet. Argon2id mínimo 19 MiB/2/1; PBKDF2-HMAC-SHA256 600.000 iterações é referenciado no contexto de FIPS-140. https://cheatsheetseries.owasp.org/cheatsheets/Password_Storage_Cheat_Sheet.html  
**[R20]** Expo SDK 58 release notes e matriz oficial do SDK. Publicado em 15/10/2026; React Native 0.88. https://expo.dev/sdk/58 e https://docs.expo.dev/versions/v58.0.0/  
**[R21]** Expo SQLite — transações assíncronas e exclusivas; `withExclusiveTransactionAsync()` abre conexão nova e não herda `foreign_keys`. https://docs.expo.dev/versions/latest/sdk/sqlite/  
**[R22]** Apple Developer — ciclo de background e snapshot de cena do iOS. https://developer.apple.com/documentation/uikit/about-the-background-execution-sequence

## Apêndice A — Inventário de telas e rotas do MVP

### A.1 Onboarding e acesso

| ID de tela | Rota sugerida | Conteúdo/ação |
|---|---|---|
| `Welcome` | `/onboarding` | Apresentação curta e finalidade do app |
| `AdultConfirmation` | `/onboarding/idade` | Confirmação explícita 18+; bloqueio se não confirmada |
| `PrivacyIntro` | `/onboarding/privacidade` | Dados locais, ausência de nuvem e limitação de recuperação |
| `PreferencesSetup` | `/onboarding/preferencias` | Unidades, fuso e preferências básicas |
| `NotificationPrimer` | `/onboarding/notificacoes` | Explicação; só pede permissão após a pessoa criar o primeiro lembrete |

### A.2 Abas

| Aba | Tela raiz | Telas internas obrigatórias |
|---|---|---|
| Hoje | `TodayHome` `/(tabs)/hoje` | `OccurrenceQuickAction`, `TodayTimeline`, `TodayEmptyState` |
| Treino | `TrainingHome` `/(tabs)/treino` | `TrainingPlanList`, `TrainingPlanEditor`, `TrainingDayEditor`, `ExercisePicker`, `ExerciseEditor`, `WorkoutSession`, `SetEntry`, `RestTimer`, `WorkoutSummary`, `ExerciseHistory`, `TrainingQueueState` |
| Saúde | `HealthHome` `/(tabs)/saude` | Subáreas `WaterHome`, `WaterSettings`, `WaterLogQuickAdd`; `DietHome`, `MealEditor`, `FoodEditor`, `MealTemplatePicker`; `MedicationHome`, `MedicationPlanEditor`, `MedicationOccurrenceDetail`, `MedicationLogAction` |
| Foco | `FocusHome` `/(tabs)/foco` | `FocusPlanEditor`, `FocusSession`, `FocusExpiredRecovery`, `FocusHistory` |
| Perfil | `ProfileHome` `/(tabs)/perfil` | `Preferences`, `CycleDiary`, `NotificationSettings`, `PrivacyCenter`, `BackupExport`, `BackupImport`, `DeleteData`, `AboutLegal` |

### A.3 Diálogos e estados que não viram telas principais

- Confirmação de pular treino, encerrar sessão, arquivar catálogo e excluir módulo.
- Confirmação de sessão de foco vencida: usar horário-alvo, ajustar término ou descartar.
- Confirmação de restauração: substitui o conjunto de dados atual; oferecer backup protegido antes.
- Estados de permissão negada, notificação não agendada, ocorrência sem slot, erro de banco, chave ausente, backup inválido, senha incorreta, divergência DB/chave, restauração concluída e exclusão por módulo concluída/abortada.
- Estado de maioridade não confirmada: bloqueia acesso e não exibe as abas.

---

## Apêndice B — Schema SQLite definitivo (congelado no Gate 0)

Todos os IDs são `TEXT` (UUID v4). Instantes temporais são ISO-8601 UTC (`TEXT`); datas locais usam `YYYY-MM-DD`; horários locais usam `HH:MM`. Todas as conexões executam e verificam `PRAGMA foreign_keys = ON` antes de qualquer transação. O DDL abaixo é o schema de destino do MVP; migrations reais são forward-only. JSON armazenado como texto (dias da semana, grupamentos e sintomas) é validado pela camada de domínio quanto à sintaxe, tipo e intervalo, antes de persistir.

```sql
-- =========================================================
-- SQLITE SCHEMA v2.3 — DDL DE REFERÊNCIA DO MVP
-- SQLite local + SQLCipher. UUIDs TEXT. ISO-8601 UTC em instantes.
-- Executar migrations pela conexão única já protegida.
-- =========================================================

PRAGMA foreign_keys = ON;

-- 1. PERFIL, CONSENTIMENTOS E PESO
CREATE TABLE profile_settings (
  id TEXT PRIMARY KEY CHECK (id = 'singleton'),
  adult_confirmed_at TEXT NOT NULL,
  adult_notice_version TEXT NOT NULL,
  display_name TEXT,
  weight_unit TEXT NOT NULL DEFAULT 'kg' CHECK (weight_unit = 'kg'),
  volume_unit TEXT NOT NULL DEFAULT 'ml' CHECK (volume_unit = 'ml'),
  time_zone_id TEXT NOT NULL,
  snooze_minutes_default INTEGER NOT NULL DEFAULT 15 CHECK (snooze_minutes_default BETWEEN 5 AND 30),
  training_allowed_days_json TEXT NOT NULL DEFAULT '[0,1,2,3,4,5,6]',
  allow_unscheduled_training INTEGER NOT NULL DEFAULT 0 CHECK (allow_unscheduled_training IN (0,1)),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE consent_records (
  id TEXT PRIMARY KEY,
  scope TEXT NOT NULL CHECK (scope IN ('cycle','medication','lockscreen_details')),
  policy_version TEXT NOT NULL,
  granted_at TEXT NOT NULL,
  revoked_at TEXT,
  CHECK (revoked_at IS NULL OR revoked_at >= granted_at)
);
CREATE INDEX idx_consent_scope_time ON consent_records(scope, granted_at DESC);

CREATE TABLE weight_logs (
  id TEXT PRIMARY KEY,
  weight_grams INTEGER NOT NULL CHECK (weight_grams > 0),
  recorded_at TEXT NOT NULL,
  notes TEXT,
  created_at TEXT NOT NULL
);
CREATE INDEX idx_weight_logs_recorded_at ON weight_logs(recorded_at);

-- 2. PLANOS RECORRENTES E OCORRÊNCIAS
CREATE TABLE recurrence_plans (
  id TEXT PRIMARY KEY,
  module_type TEXT NOT NULL CHECK (module_type IN ('training','water','medication','focus')),
  recurrence_type TEXT NOT NULL CHECK (recurrence_type IN ('once','daily','weekly_days','interval_days','daily_window')),
  local_time TEXT,
  days_of_week_json TEXT,
  interval_days INTEGER,
  anchor_date TEXT NOT NULL,
  window_start_local TEXT,
  window_end_local TEXT,
  window_interval_minutes INTEGER,
  timezone_mode TEXT NOT NULL DEFAULT 'device_local' CHECK (timezone_mode IN ('device_local','fixed_zone')),
  time_zone_id TEXT NOT NULL,
  response_window_minutes INTEGER CHECK (response_window_minutes IS NULL OR response_window_minutes >= 1),
  priority_level TEXT NOT NULL DEFAULT 'normal' CHECK (priority_level IN ('high','normal')),
  is_enabled INTEGER NOT NULL DEFAULT 1 CHECK (is_enabled IN (0,1)),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  CHECK (
    (recurrence_type = 'once' AND local_time IS NOT NULL AND days_of_week_json IS NULL AND interval_days IS NULL AND window_start_local IS NULL AND window_end_local IS NULL AND window_interval_minutes IS NULL)
    OR
    (recurrence_type = 'daily' AND local_time IS NOT NULL AND days_of_week_json IS NULL AND interval_days IS NULL AND window_start_local IS NULL AND window_end_local IS NULL AND window_interval_minutes IS NULL)
    OR
    (recurrence_type = 'weekly_days' AND local_time IS NOT NULL AND days_of_week_json IS NOT NULL AND interval_days IS NULL AND window_start_local IS NULL AND window_end_local IS NULL AND window_interval_minutes IS NULL)
    OR
    (recurrence_type = 'interval_days' AND local_time IS NOT NULL AND interval_days >= 1 AND days_of_week_json IS NULL AND window_start_local IS NULL AND window_end_local IS NULL AND window_interval_minutes IS NULL)
    OR
    (recurrence_type = 'daily_window' AND module_type = 'water' AND local_time IS NULL AND days_of_week_json IS NULL AND interval_days IS NULL AND window_start_local IS NOT NULL AND window_end_local IS NOT NULL AND window_start_local <= window_end_local AND window_interval_minutes >= 15)
  )
);

CREATE TABLE schedule_occurrences (
  id TEXT PRIMARY KEY,
  plan_id TEXT NOT NULL REFERENCES recurrence_plans(id) ON DELETE RESTRICT,
  module_type TEXT NOT NULL CHECK (module_type IN ('training','water','medication','focus')),
  occurrence_key TEXT NOT NULL,
  scheduled_at_utc TEXT NOT NULL,
  local_date TEXT NOT NULL,
  local_time TEXT NOT NULL,
  resolved_local_time TEXT,
  fold_index INTEGER NOT NULL DEFAULT 0 CHECK (fold_index IN (0,1)),
  time_zone_id TEXT NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('scheduled','completed','skipped','canceled','unanswered')),
  skip_reason TEXT CHECK (skip_reason IS NULL OR skip_reason = 'skipped_by_user'),
  cancel_reason TEXT,
  notification_id TEXT,
  response_deadline_utc TEXT,
  snooze_until TEXT,
  snooze_count INTEGER NOT NULL DEFAULT 0 CHECK (snooze_count BETWEEN 0 AND 2),
  delivery_attempt INTEGER NOT NULL DEFAULT 0 CHECK (delivery_attempt >= 0),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  UNIQUE (plan_id, occurrence_key),
  CHECK ((status = 'skipped' AND skip_reason = 'skipped_by_user') OR (status <> 'skipped' AND skip_reason IS NULL)),
  CHECK (snooze_until IS NULL OR (status = 'scheduled' AND snooze_until >= scheduled_at_utc)),
  CHECK (response_deadline_utc IS NULL OR response_deadline_utc >= scheduled_at_utc)
);
CREATE INDEX idx_occurrences_status_delivery ON schedule_occurrences(status, scheduled_at_utc);
CREATE INDEX idx_occurrences_date_module ON schedule_occurrences(local_date, module_type);
CREATE UNIQUE INDEX idx_occurrence_notification_id ON schedule_occurrences(notification_id) WHERE notification_id IS NOT NULL;
CREATE UNIQUE INDEX idx_only_one_scheduled_training ON schedule_occurrences(module_type) WHERE module_type = 'training' AND status = 'scheduled';

-- 3. TREINO
CREATE TABLE training_plans (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  is_active INTEGER NOT NULL DEFAULT 1 CHECK (is_active IN (0,1)),
  revision INTEGER NOT NULL DEFAULT 1 CHECK (revision >= 1),
  recurrence_plan_id TEXT NOT NULL UNIQUE REFERENCES recurrence_plans(id) ON DELETE RESTRICT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  archived_at TEXT
);
CREATE UNIQUE INDEX idx_training_one_active_plan ON training_plans(is_active) WHERE is_active = 1 AND archived_at IS NULL;

CREATE TABLE training_days (
  id TEXT PRIMARY KEY,
  plan_id TEXT NOT NULL REFERENCES training_plans(id) ON DELETE RESTRICT,
  sequence_index INTEGER NOT NULL CHECK (sequence_index >= 0),
  label TEXT NOT NULL,
  created_at TEXT NOT NULL,
  UNIQUE (plan_id, sequence_index),
  UNIQUE (id, plan_id)
);

CREATE TABLE training_queue_state (
  plan_id TEXT PRIMARY KEY REFERENCES training_plans(id) ON DELETE RESTRICT,
  next_training_day_id TEXT NOT NULL,
  advance_count INTEGER NOT NULL DEFAULT 0 CHECK (advance_count >= 0),
  updated_at TEXT NOT NULL,
  FOREIGN KEY (next_training_day_id, plan_id) REFERENCES training_days(id, plan_id) ON DELETE RESTRICT
);

CREATE TABLE exercise_definitions (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  instructions TEXT NOT NULL DEFAULT '',
  primary_group TEXT NOT NULL,
  secondary_groups_json TEXT NOT NULL DEFAULT '[]',
  equipment TEXT NOT NULL,
  exercise_type TEXT NOT NULL,
  tracking_mode TEXT NOT NULL CHECK (tracking_mode IN ('weight_reps','bodyweight_reps','duration_seconds')),
  load_increment_grams INTEGER CHECK (load_increment_grams IS NULL OR load_increment_grams > 0),
  notes TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  archived_at TEXT
);

CREATE TABLE plan_exercises (
  id TEXT PRIMARY KEY,
  training_day_id TEXT NOT NULL REFERENCES training_days(id) ON DELETE RESTRICT,
  exercise_id TEXT NOT NULL REFERENCES exercise_definitions(id) ON DELETE RESTRICT,
  sequence_index INTEGER NOT NULL CHECK (sequence_index >= 0),
  planned_sets INTEGER NOT NULL CHECK (planned_sets >= 1),
  rep_min INTEGER CHECK (rep_min IS NULL OR rep_min >= 1),
  rep_max INTEGER CHECK (rep_max IS NULL OR (rep_min IS NOT NULL AND rep_max >= rep_min)),
  rest_seconds INTEGER CHECK (rest_seconds IS NULL OR rest_seconds >= 0),
  target_rir INTEGER CHECK (target_rir IS NULL OR target_rir BETWEEN 0 AND 10),
  created_at TEXT NOT NULL,
  UNIQUE (training_day_id, sequence_index)
);

CREATE TABLE workout_sessions (
  id TEXT PRIMARY KEY,
  training_plan_id TEXT REFERENCES training_plans(id) ON DELETE RESTRICT,
  training_plan_revision_snapshot INTEGER,
  training_day_id_snapshot TEXT,
  training_day_label_snapshot TEXT,
  queue_sequence INTEGER,
  source_occurrence_id TEXT UNIQUE REFERENCES schedule_occurrences(id) ON DELETE RESTRICT,
  started_at TEXT NOT NULL,
  ended_at TEXT,
  status TEXT NOT NULL CHECK (status IN ('in_progress','completed','discarded')),
  created_at TEXT NOT NULL,
  CHECK ((status = 'in_progress' AND ended_at IS NULL) OR (status IN ('completed','discarded') AND ended_at IS NOT NULL)),
  CHECK (training_plan_id IS NOT NULL OR source_occurrence_id IS NULL)
);
CREATE INDEX idx_workout_sessions_started ON workout_sessions(started_at);
CREATE UNIQUE INDEX idx_one_workout_in_progress ON workout_sessions(status) WHERE status = 'in_progress';

CREATE TABLE set_logs (
  id TEXT PRIMARY KEY,
  session_id TEXT NOT NULL REFERENCES workout_sessions(id) ON DELETE RESTRICT,
  plan_exercise_id TEXT REFERENCES plan_exercises(id) ON DELETE RESTRICT,
  exercise_id TEXT REFERENCES exercise_definitions(id) ON DELETE RESTRICT,
  exercise_name_snapshot TEXT NOT NULL,
  tracking_mode_snapshot TEXT NOT NULL CHECK (tracking_mode_snapshot IN ('weight_reps','bodyweight_reps','duration_seconds')),
  equipment_snapshot TEXT NOT NULL,
  set_index INTEGER NOT NULL CHECK (set_index >= 1),
  load_grams INTEGER CHECK (load_grams IS NULL OR load_grams >= 0),
  reps INTEGER CHECK (reps IS NULL OR reps >= 0),
  duration_seconds INTEGER CHECK (duration_seconds IS NULL OR duration_seconds >= 0),
  is_warmup INTEGER NOT NULL DEFAULT 0 CHECK (is_warmup IN (0,1)),
  rir INTEGER CHECK (rir IS NULL OR rir BETWEEN 0 AND 10),
  logged_at TEXT NOT NULL,
  created_at TEXT NOT NULL,
  CHECK (
    (tracking_mode_snapshot = 'weight_reps' AND load_grams IS NOT NULL AND reps IS NOT NULL AND duration_seconds IS NULL)
    OR (tracking_mode_snapshot = 'bodyweight_reps' AND reps IS NOT NULL AND duration_seconds IS NULL)
    OR (tracking_mode_snapshot = 'duration_seconds' AND duration_seconds IS NOT NULL AND load_grams IS NULL AND reps IS NULL)
  )
);
CREATE INDEX idx_set_logs_session ON set_logs(session_id, set_index);

CREATE TABLE rest_timer_sessions (
  id TEXT PRIMARY KEY,
  workout_session_id TEXT NOT NULL REFERENCES workout_sessions(id) ON DELETE RESTRICT,
  duration_seconds_snapshot INTEGER NOT NULL CHECK (duration_seconds_snapshot >= 0),
  started_at TEXT NOT NULL,
  ends_at TEXT NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('running','completed','canceled')),
  notification_id TEXT UNIQUE,
  updated_at TEXT NOT NULL,
  CHECK (ends_at >= started_at)
);
CREATE INDEX idx_rest_timers_session ON rest_timer_sessions(workout_session_id, started_at);
CREATE UNIQUE INDEX idx_one_running_rest_timer ON rest_timer_sessions(status) WHERE status = 'running';

-- 4. ÁGUA: janela e recorrência ficam somente em recurrence_plans
CREATE TABLE water_settings (
  id TEXT PRIMARY KEY,
  recurrence_plan_id TEXT NOT NULL UNIQUE REFERENCES recurrence_plans(id) ON DELETE RESTRICT,
  suggested_amount_ml INTEGER NOT NULL CHECK (suggested_amount_ml > 0),
  daily_goal_ml INTEGER CHECK (daily_goal_ml IS NULL OR daily_goal_ml > 0),
  updated_at TEXT NOT NULL
);

CREATE TABLE water_logs (
  id TEXT PRIMARY KEY,
  amount_ml INTEGER NOT NULL CHECK (amount_ml > 0),
  occurred_at TEXT NOT NULL,
  source TEXT NOT NULL CHECK (source IN ('manual','notification_action','late_confirmation','quick_add')),
  occurrence_id TEXT REFERENCES schedule_occurrences(id) ON DELETE RESTRICT,
  created_at TEXT NOT NULL,
  CHECK ((source IN ('notification_action','late_confirmation') AND occurrence_id IS NOT NULL) OR (source IN ('manual','quick_add') AND occurrence_id IS NULL))
);
CREATE INDEX idx_water_logs_occurred ON water_logs(occurred_at);
CREATE UNIQUE INDEX idx_water_one_log_per_occurrence ON water_logs(occurrence_id) WHERE occurrence_id IS NOT NULL;

-- 5. DIETA
CREATE TABLE foods (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  base_quantity_milli INTEGER NOT NULL CHECK (base_quantity_milli > 0),
  base_unit TEXT NOT NULL CHECK (base_unit IN ('g','ml','unit')),
  energy_per_base_milli_kcal INTEGER NOT NULL CHECK (energy_per_base_milli_kcal >= 0),
  protein_per_base_mg INTEGER NOT NULL CHECK (protein_per_base_mg >= 0),
  carbs_per_base_mg INTEGER NOT NULL CHECK (carbs_per_base_mg >= 0),
  fat_per_base_mg INTEGER NOT NULL CHECK (fat_per_base_mg >= 0),
  revision INTEGER NOT NULL DEFAULT 1 CHECK (revision >= 1),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  archived_at TEXT
);

CREATE TABLE meal_templates (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  meal_type TEXT NOT NULL CHECK (meal_type IN ('breakfast','lunch','snack','dinner','other')),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  archived_at TEXT
);

CREATE TABLE meal_template_items (
  id TEXT PRIMARY KEY,
  template_id TEXT NOT NULL REFERENCES meal_templates(id) ON DELETE RESTRICT,
  food_id TEXT REFERENCES foods(id) ON DELETE RESTRICT,
  food_name_snapshot TEXT NOT NULL,
  base_quantity_milli_snapshot INTEGER NOT NULL CHECK (base_quantity_milli_snapshot > 0),
  base_unit_snapshot TEXT NOT NULL CHECK (base_unit_snapshot IN ('g','ml','unit')),
  default_quantity_milli INTEGER NOT NULL CHECK (default_quantity_milli > 0),
  energy_per_base_milli_kcal_snapshot INTEGER NOT NULL CHECK (energy_per_base_milli_kcal_snapshot >= 0),
  protein_per_base_mg_snapshot INTEGER NOT NULL CHECK (protein_per_base_mg_snapshot >= 0),
  carbs_per_base_mg_snapshot INTEGER NOT NULL CHECK (carbs_per_base_mg_snapshot >= 0),
  fat_per_base_mg_snapshot INTEGER NOT NULL CHECK (fat_per_base_mg_snapshot >= 0)
);

CREATE TABLE meal_records (
  id TEXT PRIMARY KEY,
  occurred_at TEXT NOT NULL,
  meal_type TEXT NOT NULL CHECK (meal_type IN ('breakfast','lunch','snack','dinner','other')),
  notes TEXT,
  created_at TEXT NOT NULL
);
CREATE INDEX idx_meal_records_occurred ON meal_records(occurred_at);

CREATE TABLE meal_items (
  id TEXT PRIMARY KEY,
  meal_record_id TEXT NOT NULL REFERENCES meal_records(id) ON DELETE RESTRICT,
  food_id TEXT REFERENCES foods(id) ON DELETE RESTRICT,
  food_name_snapshot TEXT NOT NULL,
  base_quantity_milli_snapshot INTEGER NOT NULL CHECK (base_quantity_milli_snapshot > 0),
  base_unit_snapshot TEXT NOT NULL CHECK (base_unit_snapshot IN ('g','ml','unit')),
  consumed_quantity_milli INTEGER NOT NULL CHECK (consumed_quantity_milli > 0),
  energy_per_base_milli_kcal_snapshot INTEGER NOT NULL CHECK (energy_per_base_milli_kcal_snapshot >= 0),
  protein_per_base_mg_snapshot INTEGER NOT NULL CHECK (protein_per_base_mg_snapshot >= 0),
  carbs_per_base_mg_snapshot INTEGER NOT NULL CHECK (carbs_per_base_mg_snapshot >= 0),
  fat_per_base_mg_snapshot INTEGER NOT NULL CHECK (fat_per_base_mg_snapshot >= 0),
  energy_total_milli_kcal INTEGER NOT NULL CHECK (energy_total_milli_kcal >= 0),
  protein_total_mg INTEGER NOT NULL CHECK (protein_total_mg >= 0),
  carbs_total_mg INTEGER NOT NULL CHECK (carbs_total_mg >= 0),
  fat_total_mg INTEGER NOT NULL CHECK (fat_total_mg >= 0)
);
CREATE INDEX idx_meal_items_record ON meal_items(meal_record_id);

CREATE TABLE diet_goals (
  id TEXT PRIMARY KEY CHECK (id = 'current'),
  daily_energy_kcal INTEGER CHECK (daily_energy_kcal IS NULL OR daily_energy_kcal >= 0),
  daily_protein_g INTEGER CHECK (daily_protein_g IS NULL OR daily_protein_g >= 0),
  daily_carbs_g INTEGER CHECK (daily_carbs_g IS NULL OR daily_carbs_g >= 0),
  daily_fat_g INTEGER CHECK (daily_fat_g IS NULL OR daily_fat_g >= 0),
  updated_at TEXT NOT NULL,
  CHECK (daily_energy_kcal IS NOT NULL OR daily_protein_g IS NOT NULL OR daily_carbs_g IS NOT NULL OR daily_fat_g IS NOT NULL)
);

-- 6. MEDICAMENTOS
CREATE TABLE medication_plans (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  instructions_text TEXT NOT NULL,
  revision INTEGER NOT NULL DEFAULT 1 CHECK (revision >= 1),
  recurrence_plan_id TEXT NOT NULL UNIQUE REFERENCES recurrence_plans(id) ON DELETE RESTRICT,
  starts_on TEXT,
  ends_on TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  archived_at TEXT,
  CHECK (starts_on IS NULL OR ends_on IS NULL OR ends_on >= starts_on)
);

CREATE TABLE medication_logs (
  id TEXT PRIMARY KEY,
  occurrence_id TEXT NOT NULL UNIQUE REFERENCES schedule_occurrences(id) ON DELETE RESTRICT,
  status TEXT NOT NULL CHECK (status IN ('taken','taken_late','not_taken')),
  medication_name_snapshot TEXT NOT NULL,
  instructions_snapshot TEXT NOT NULL,
  scheduled_at_snapshot TEXT NOT NULL,
  plan_version_snapshot INTEGER NOT NULL CHECK (plan_version_snapshot >= 1),
  recorded_at TEXT NOT NULL,
  created_at TEXT NOT NULL
);
CREATE INDEX idx_medication_logs_recorded ON medication_logs(recorded_at);

-- 7. FOCO
CREATE TABLE focus_plans (
  id TEXT PRIMARY KEY,
  activity_name TEXT NOT NULL,
  target_duration_seconds INTEGER NOT NULL CHECK (target_duration_seconds > 0),
  weekly_target_seconds INTEGER CHECK (weekly_target_seconds IS NULL OR weekly_target_seconds > 0),
  revision INTEGER NOT NULL DEFAULT 1 CHECK (revision >= 1),
  recurrence_plan_id TEXT NOT NULL UNIQUE REFERENCES recurrence_plans(id) ON DELETE RESTRICT,
  is_active INTEGER NOT NULL DEFAULT 1 CHECK (is_active IN (0,1)),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  archived_at TEXT
);

CREATE TABLE focus_sessions (
  id TEXT PRIMARY KEY,
  plan_id TEXT REFERENCES focus_plans(id) ON DELETE RESTRICT,
  source_occurrence_id TEXT UNIQUE REFERENCES schedule_occurrences(id) ON DELETE RESTRICT,
  notification_id TEXT UNIQUE,
  activity_name_snapshot TEXT NOT NULL,
  target_duration_seconds_snapshot INTEGER NOT NULL CHECK (target_duration_seconds_snapshot > 0),
  plan_revision_snapshot INTEGER NOT NULL CHECK (plan_revision_snapshot >= 1),
  started_at TEXT NOT NULL,
  target_ends_at TEXT NOT NULL,
  ended_at TEXT,
  end_confirmation_source TEXT CHECK (end_confirmation_source IS NULL OR end_confirmation_source IN ('normal','expired_target','expired_manual','discarded')),
  status TEXT NOT NULL CHECK (status IN ('active','paused','completed','discarded')),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  CHECK (target_ends_at >= started_at),
  CHECK (plan_id IS NOT NULL OR source_occurrence_id IS NULL),
  CHECK (
    (status IN ('active','paused') AND ended_at IS NULL AND end_confirmation_source IS NULL)
    OR (status = 'completed' AND ended_at IS NOT NULL AND end_confirmation_source IN ('normal','expired_target','expired_manual'))
    OR (status = 'discarded' AND ended_at IS NOT NULL AND end_confirmation_source = 'discarded')
  )
);
CREATE INDEX idx_focus_sessions_started ON focus_sessions(started_at);
CREATE UNIQUE INDEX idx_one_focus_session_open ON focus_sessions((1)) WHERE status IN ('active','paused');

CREATE TABLE focus_pauses (
  id TEXT PRIMARY KEY,
  session_id TEXT NOT NULL REFERENCES focus_sessions(id) ON DELETE RESTRICT,
  started_at TEXT NOT NULL,
  ended_at TEXT,
  CHECK (ended_at IS NULL OR ended_at >= started_at)
);
CREATE INDEX idx_focus_pauses_session ON focus_pauses(session_id, started_at);
CREATE UNIQUE INDEX idx_one_open_pause_per_session ON focus_pauses(session_id) WHERE ended_at IS NULL;

-- 8. CICLO MENSTRUAL (OPCIONAL)
CREATE TABLE cycle_entries (
  id TEXT PRIMARY KEY,
  entry_type TEXT NOT NULL CHECK (entry_type IN ('bleeding_start','daily_log')),
  occurred_on TEXT NOT NULL,
  symptoms_json TEXT NOT NULL DEFAULT '[]',
  energy_level INTEGER CHECK (energy_level IS NULL OR energy_level BETWEEN 1 AND 5),
  notes TEXT,
  created_at TEXT NOT NULL
);
CREATE INDEX idx_cycle_entries_date ON cycle_entries(occurred_on);

-- 9. EVENTOS FACTUAIS E XP
CREATE TABLE activity_events (
  id TEXT PRIMARY KEY,
  event_key TEXT NOT NULL UNIQUE,
  event_type TEXT NOT NULL CHECK (event_type IN ('training_session_completed','water_logged','meal_logged','medication_logged','focus_session_completed','cycle_entry_created','record_corrected','record_deleted')),
  occurred_at TEXT NOT NULL,
  module_type TEXT NOT NULL CHECK (module_type IN ('training','water','diet','medication','focus','cycle')),
  source_record_type TEXT NOT NULL CHECK (source_record_type IN ('workout_session','water_log','meal_record','medication_log','focus_session','cycle_entry')),
  source_record_id TEXT NOT NULL,
  schema_version INTEGER NOT NULL DEFAULT 1 CHECK (schema_version >= 1),
  created_at TEXT NOT NULL
);
CREATE INDEX idx_activity_events_occurred ON activity_events(occurred_at, module_type);
CREATE INDEX idx_activity_events_source ON activity_events(module_type, source_record_type, source_record_id);

CREATE TABLE xp_ledger (
  id TEXT PRIMARY KEY,
  reward_key TEXT NOT NULL,
  source_event_id TEXT NOT NULL REFERENCES activity_events(id) ON DELETE RESTRICT,
  rule_id TEXT NOT NULL,
  entry_type TEXT NOT NULL CHECK (entry_type IN ('award','reversal')),
  reverses_ledger_id TEXT REFERENCES xp_ledger(id) ON DELETE RESTRICT,
  module_type TEXT NOT NULL CHECK (module_type IN ('training','focus')),
  activity_ref_id TEXT NOT NULL,
  local_date TEXT NOT NULL,
  xp_amount INTEGER NOT NULL,
  created_at TEXT NOT NULL,
  CHECK (
    (entry_type = 'award' AND xp_amount > 0 AND reverses_ledger_id IS NULL)
    OR (entry_type = 'reversal' AND xp_amount < 0 AND reverses_ledger_id IS NOT NULL)
  )
);
CREATE UNIQUE INDEX idx_xp_award_reward_key ON xp_ledger(reward_key) WHERE entry_type = 'award';
CREATE UNIQUE INDEX idx_xp_one_reversal_per_award ON xp_ledger(reverses_ledger_id) WHERE entry_type = 'reversal';
CREATE INDEX idx_xp_daily_cap ON xp_ledger(module_type, activity_ref_id, local_date);

CREATE TRIGGER trg_xp_reversal_valid_insert
BEFORE INSERT ON xp_ledger
WHEN NEW.entry_type = 'reversal'
BEGIN
  SELECT CASE WHEN NOT EXISTS (
    SELECT 1 FROM xp_ledger a
    WHERE a.id = NEW.reverses_ledger_id
      AND a.entry_type = 'award'
      AND a.xp_amount = -NEW.xp_amount
      AND a.reward_key = NEW.reward_key
      AND a.module_type = NEW.module_type
      AND a.activity_ref_id = NEW.activity_ref_id
      AND a.local_date = NEW.local_date
  ) THEN RAISE(ABORT, 'invalid xp reversal') END;
END;

CREATE TABLE collection_unlocks (
  id TEXT PRIMARY KEY,
  cosmetic_item_id TEXT NOT NULL UNIQUE,
  source_milestone TEXT NOT NULL,
  unlocked_at TEXT NOT NULL
);

-- 10. TRIGGERS DE COMPATIBILIDADE DE MÓDULO/RECORRÊNCIA
CREATE TRIGGER trg_training_plan_recurrence_module_insert
BEFORE INSERT ON training_plans
WHEN (SELECT module_type FROM recurrence_plans WHERE id = NEW.recurrence_plan_id) IS NOT 'training'
BEGIN SELECT RAISE(ABORT, 'training plan requires training recurrence'); END;
CREATE TRIGGER trg_training_plan_recurrence_module_update
BEFORE UPDATE OF recurrence_plan_id ON training_plans
WHEN (SELECT module_type FROM recurrence_plans WHERE id = NEW.recurrence_plan_id) IS NOT 'training'
BEGIN SELECT RAISE(ABORT, 'training plan requires training recurrence'); END;

CREATE TRIGGER trg_water_plan_recurrence_module_insert
BEFORE INSERT ON water_settings
WHEN (SELECT module_type FROM recurrence_plans WHERE id = NEW.recurrence_plan_id) IS NOT 'water'
  OR (SELECT recurrence_type FROM recurrence_plans WHERE id = NEW.recurrence_plan_id) IS NOT 'daily_window'
BEGIN SELECT RAISE(ABORT, 'water settings require a water daily_window recurrence'); END;
CREATE TRIGGER trg_water_plan_recurrence_module_update
BEFORE UPDATE OF recurrence_plan_id ON water_settings
WHEN (SELECT module_type FROM recurrence_plans WHERE id = NEW.recurrence_plan_id) IS NOT 'water'
  OR (SELECT recurrence_type FROM recurrence_plans WHERE id = NEW.recurrence_plan_id) IS NOT 'daily_window'
BEGIN SELECT RAISE(ABORT, 'water settings require a water daily_window recurrence'); END;

CREATE TRIGGER trg_medication_plan_recurrence_module_insert
BEFORE INSERT ON medication_plans
WHEN (SELECT module_type FROM recurrence_plans WHERE id = NEW.recurrence_plan_id) IS NOT 'medication'
BEGIN SELECT RAISE(ABORT, 'medication plan requires medication recurrence'); END;
CREATE TRIGGER trg_medication_plan_recurrence_module_update
BEFORE UPDATE OF recurrence_plan_id ON medication_plans
WHEN (SELECT module_type FROM recurrence_plans WHERE id = NEW.recurrence_plan_id) IS NOT 'medication'
BEGIN SELECT RAISE(ABORT, 'medication plan requires medication recurrence'); END;

CREATE TRIGGER trg_focus_plan_recurrence_module_insert
BEFORE INSERT ON focus_plans
WHEN (SELECT module_type FROM recurrence_plans WHERE id = NEW.recurrence_plan_id) IS NOT 'focus'
BEGIN SELECT RAISE(ABORT, 'focus plan requires focus recurrence'); END;
CREATE TRIGGER trg_focus_plan_recurrence_module_update
BEFORE UPDATE OF recurrence_plan_id ON focus_plans
WHEN (SELECT module_type FROM recurrence_plans WHERE id = NEW.recurrence_plan_id) IS NOT 'focus'
BEGIN SELECT RAISE(ABORT, 'focus plan requires focus recurrence'); END;

CREATE TRIGGER trg_occurrence_module_type_insert
BEFORE INSERT ON schedule_occurrences
WHEN (SELECT module_type FROM recurrence_plans WHERE id = NEW.plan_id) IS NOT NEW.module_type
BEGIN SELECT RAISE(ABORT, 'occurrence module_type must match recurrence plan'); END;
CREATE TRIGGER trg_occurrence_module_type_update
BEFORE UPDATE OF plan_id, module_type ON schedule_occurrences
WHEN (SELECT module_type FROM recurrence_plans WHERE id = NEW.plan_id) IS NOT NEW.module_type
BEGIN SELECT RAISE(ABORT, 'occurrence module_type must match recurrence plan'); END;

CREATE TRIGGER trg_training_queue_state_day_insert
BEFORE INSERT ON training_queue_state
WHEN NOT EXISTS (
  SELECT 1 FROM training_days d WHERE d.id = NEW.next_training_day_id AND d.plan_id = NEW.plan_id
)
BEGIN SELECT RAISE(ABORT, 'queue day must belong to training plan'); END;
CREATE TRIGGER trg_training_queue_state_day_update
BEFORE UPDATE OF next_training_day_id, plan_id ON training_queue_state
WHEN NOT EXISTS (
  SELECT 1 FROM training_days d WHERE d.id = NEW.next_training_day_id AND d.plan_id = NEW.plan_id
)
BEGIN SELECT RAISE(ABORT, 'queue day must belong to training plan'); END;

CREATE TRIGGER trg_workout_occurrence_type_insert
BEFORE INSERT ON workout_sessions
WHEN NEW.source_occurrence_id IS NOT NULL AND (SELECT module_type FROM schedule_occurrences WHERE id = NEW.source_occurrence_id) IS NOT 'training'
BEGIN SELECT RAISE(ABORT, 'workout session requires training occurrence'); END;
CREATE TRIGGER trg_water_log_occurrence_type_insert
BEFORE INSERT ON water_logs
WHEN NEW.occurrence_id IS NOT NULL AND (SELECT module_type FROM schedule_occurrences WHERE id = NEW.occurrence_id) IS NOT 'water'
BEGIN SELECT RAISE(ABORT, 'water log requires water occurrence'); END;
CREATE TRIGGER trg_medication_log_occurrence_type_insert
BEFORE INSERT ON medication_logs
WHEN (SELECT module_type FROM schedule_occurrences WHERE id = NEW.occurrence_id) IS NOT 'medication'
BEGIN SELECT RAISE(ABORT, 'medication log requires medication occurrence'); END;
CREATE TRIGGER trg_focus_session_occurrence_type_insert
BEFORE INSERT ON focus_sessions
WHEN NEW.source_occurrence_id IS NOT NULL AND (SELECT module_type FROM schedule_occurrences WHERE id = NEW.source_occurrence_id) IS NOT 'focus'
BEGIN SELECT RAISE(ABORT, 'focus session requires focus occurrence'); END;

-- Revalidar vínculos também em UPDATE: a integridade não pode depender apenas de INSERT.
CREATE TRIGGER trg_workout_occurrence_plan_insert
BEFORE INSERT ON workout_sessions
WHEN NEW.source_occurrence_id IS NOT NULL AND NOT EXISTS (
  SELECT 1 FROM schedule_occurrences so
  JOIN training_plans tp ON tp.id = NEW.training_plan_id
  WHERE so.id = NEW.source_occurrence_id AND so.plan_id = tp.recurrence_plan_id
)
BEGIN SELECT RAISE(ABORT, 'workout occurrence must belong to selected training plan'); END;
CREATE TRIGGER trg_workout_occurrence_plan_update
BEFORE UPDATE OF source_occurrence_id, training_plan_id ON workout_sessions
WHEN NEW.source_occurrence_id IS NOT NULL AND NOT EXISTS (
  SELECT 1 FROM schedule_occurrences so
  JOIN training_plans tp ON tp.id = NEW.training_plan_id
  WHERE so.id = NEW.source_occurrence_id AND so.plan_id = tp.recurrence_plan_id
)
BEGIN SELECT RAISE(ABORT, 'workout occurrence must belong to selected training plan'); END;

CREATE TRIGGER trg_water_log_occurrence_plan_insert
BEFORE INSERT ON water_logs
WHEN NEW.occurrence_id IS NOT NULL AND NOT EXISTS (
  SELECT 1 FROM schedule_occurrences so
  JOIN water_settings ws ON ws.recurrence_plan_id = so.plan_id
  WHERE so.id = NEW.occurrence_id
)
BEGIN SELECT RAISE(ABORT, 'water log occurrence must belong to water settings plan'); END;
CREATE TRIGGER trg_water_log_occurrence_plan_update
BEFORE UPDATE OF occurrence_id ON water_logs
WHEN NEW.occurrence_id IS NOT NULL AND NOT EXISTS (
  SELECT 1 FROM schedule_occurrences so
  JOIN water_settings ws ON ws.recurrence_plan_id = so.plan_id
  WHERE so.id = NEW.occurrence_id
)
BEGIN SELECT RAISE(ABORT, 'water log occurrence must belong to water settings plan'); END;

CREATE TRIGGER trg_medication_log_occurrence_plan_insert
BEFORE INSERT ON medication_logs
WHEN NOT EXISTS (
  SELECT 1 FROM schedule_occurrences so
  JOIN medication_plans mp ON mp.recurrence_plan_id = so.plan_id
  WHERE so.id = NEW.occurrence_id
)
BEGIN SELECT RAISE(ABORT, 'medication log occurrence must belong to medication plan'); END;
CREATE TRIGGER trg_medication_log_occurrence_plan_update
BEFORE UPDATE OF occurrence_id ON medication_logs
WHEN NOT EXISTS (
  SELECT 1 FROM schedule_occurrences so
  JOIN medication_plans mp ON mp.recurrence_plan_id = so.plan_id
  WHERE so.id = NEW.occurrence_id
)
BEGIN SELECT RAISE(ABORT, 'medication log occurrence must belong to medication plan'); END;

CREATE TRIGGER trg_focus_session_occurrence_plan_insert
BEFORE INSERT ON focus_sessions
WHEN NEW.source_occurrence_id IS NOT NULL AND NOT EXISTS (
  SELECT 1 FROM schedule_occurrences so
  JOIN focus_plans fp ON fp.recurrence_plan_id = so.plan_id
  WHERE so.id = NEW.source_occurrence_id AND fp.id = NEW.plan_id
)
BEGIN SELECT RAISE(ABORT, 'focus session occurrence must belong to selected focus plan'); END;
CREATE TRIGGER trg_focus_session_occurrence_plan_update
BEFORE UPDATE OF source_occurrence_id, plan_id ON focus_sessions
WHEN NEW.source_occurrence_id IS NOT NULL AND NOT EXISTS (
  SELECT 1 FROM schedule_occurrences so
  JOIN focus_plans fp ON fp.recurrence_plan_id = so.plan_id
  WHERE so.id = NEW.source_occurrence_id AND fp.id = NEW.plan_id
)
BEGIN SELECT RAISE(ABORT, 'focus session occurrence must belong to selected focus plan'); END;

CREATE TRIGGER trg_workout_occurrence_type_update
BEFORE UPDATE OF source_occurrence_id ON workout_sessions
WHEN NEW.source_occurrence_id IS NOT NULL AND (SELECT module_type FROM schedule_occurrences WHERE id = NEW.source_occurrence_id) IS NOT 'training'
BEGIN SELECT RAISE(ABORT, 'workout session requires training occurrence'); END;
CREATE TRIGGER trg_water_log_occurrence_type_update
BEFORE UPDATE OF occurrence_id ON water_logs
WHEN NEW.occurrence_id IS NOT NULL AND (SELECT module_type FROM schedule_occurrences WHERE id = NEW.occurrence_id) IS NOT 'water'
BEGIN SELECT RAISE(ABORT, 'water log requires water occurrence'); END;
CREATE TRIGGER trg_medication_log_occurrence_type_update
BEFORE UPDATE OF occurrence_id ON medication_logs
WHEN (SELECT module_type FROM schedule_occurrences WHERE id = NEW.occurrence_id) IS NOT 'medication'
BEGIN SELECT RAISE(ABORT, 'medication log requires medication occurrence'); END;
CREATE TRIGGER trg_focus_session_occurrence_type_update
BEFORE UPDATE OF source_occurrence_id ON focus_sessions
WHEN NEW.source_occurrence_id IS NOT NULL AND (SELECT module_type FROM schedule_occurrences WHERE id = NEW.source_occurrence_id) IS NOT 'focus'
BEGIN SELECT RAISE(ABORT, 'focus session requires focus occurrence'); END;

-- Mapeamento factual entre módulo, tipo do registro de origem e tipo de evento.
CREATE TRIGGER trg_recurrence_plan_owner_update
BEFORE UPDATE OF module_type, recurrence_type ON recurrence_plans
WHEN
  (EXISTS (SELECT 1 FROM training_plans WHERE recurrence_plan_id = OLD.id) AND NEW.module_type IS NOT 'training') OR
  (EXISTS (SELECT 1 FROM water_settings WHERE recurrence_plan_id = OLD.id) AND (NEW.module_type IS NOT 'water' OR NEW.recurrence_type IS NOT 'daily_window')) OR
  (EXISTS (SELECT 1 FROM medication_plans WHERE recurrence_plan_id = OLD.id) AND NEW.module_type IS NOT 'medication') OR
  (EXISTS (SELECT 1 FROM focus_plans WHERE recurrence_plan_id = OLD.id) AND NEW.module_type IS NOT 'focus')
BEGIN SELECT RAISE(ABORT, 'recurrence plan type cannot conflict with owner'); END;

CREATE TRIGGER trg_activity_event_source_insert
BEFORE INSERT ON activity_events
WHEN
  (NEW.source_record_type = 'workout_session' AND NEW.module_type IS NOT 'training') OR
  (NEW.source_record_type = 'water_log' AND NEW.module_type IS NOT 'water') OR
  (NEW.source_record_type = 'meal_record' AND NEW.module_type IS NOT 'diet') OR
  (NEW.source_record_type = 'medication_log' AND NEW.module_type IS NOT 'medication') OR
  (NEW.source_record_type = 'focus_session' AND NEW.module_type IS NOT 'focus') OR
  (NEW.source_record_type = 'cycle_entry' AND NEW.module_type IS NOT 'cycle') OR
  (NEW.event_type = 'training_session_completed' AND (NEW.module_type IS NOT 'training' OR NEW.source_record_type IS NOT 'workout_session')) OR
  (NEW.event_type = 'water_logged' AND (NEW.module_type IS NOT 'water' OR NEW.source_record_type IS NOT 'water_log')) OR
  (NEW.event_type = 'meal_logged' AND (NEW.module_type IS NOT 'diet' OR NEW.source_record_type IS NOT 'meal_record')) OR
  (NEW.event_type = 'medication_logged' AND (NEW.module_type IS NOT 'medication' OR NEW.source_record_type IS NOT 'medication_log')) OR
  (NEW.event_type = 'focus_session_completed' AND (NEW.module_type IS NOT 'focus' OR NEW.source_record_type IS NOT 'focus_session')) OR
  (NEW.event_type = 'cycle_entry_created' AND (NEW.module_type IS NOT 'cycle' OR NEW.source_record_type IS NOT 'cycle_entry'))
BEGIN SELECT RAISE(ABORT, 'activity event source/module/type mismatch'); END;
CREATE TRIGGER trg_activity_event_source_update
BEFORE UPDATE OF module_type, source_record_type, event_type ON activity_events
WHEN
  (NEW.source_record_type = 'workout_session' AND NEW.module_type IS NOT 'training') OR
  (NEW.source_record_type = 'water_log' AND NEW.module_type IS NOT 'water') OR
  (NEW.source_record_type = 'meal_record' AND NEW.module_type IS NOT 'diet') OR
  (NEW.source_record_type = 'medication_log' AND NEW.module_type IS NOT 'medication') OR
  (NEW.source_record_type = 'focus_session' AND NEW.module_type IS NOT 'focus') OR
  (NEW.source_record_type = 'cycle_entry' AND NEW.module_type IS NOT 'cycle') OR
  (NEW.event_type = 'training_session_completed' AND (NEW.module_type IS NOT 'training' OR NEW.source_record_type IS NOT 'workout_session')) OR
  (NEW.event_type = 'water_logged' AND (NEW.module_type IS NOT 'water' OR NEW.source_record_type IS NOT 'water_log')) OR
  (NEW.event_type = 'meal_logged' AND (NEW.module_type IS NOT 'diet' OR NEW.source_record_type IS NOT 'meal_record')) OR
  (NEW.event_type = 'medication_logged' AND (NEW.module_type IS NOT 'medication' OR NEW.source_record_type IS NOT 'medication_log')) OR
  (NEW.event_type = 'focus_session_completed' AND (NEW.module_type IS NOT 'focus' OR NEW.source_record_type IS NOT 'focus_session')) OR
  (NEW.event_type = 'cycle_entry_created' AND (NEW.module_type IS NOT 'cycle' OR NEW.source_record_type IS NOT 'cycle_entry'))
BEGIN SELECT RAISE(ABORT, 'activity event source/module/type mismatch'); END;

CREATE TRIGGER trg_xp_event_consistency_insert
BEFORE INSERT ON xp_ledger
WHEN NOT EXISTS (
  SELECT 1 FROM activity_events e
  WHERE e.id = NEW.source_event_id
    AND e.module_type = NEW.module_type
    AND (
      (NEW.entry_type = 'award' AND ((NEW.module_type = 'training' AND e.event_type = 'training_session_completed') OR (NEW.module_type = 'focus' AND e.event_type = 'focus_session_completed')))
      OR
      (NEW.entry_type = 'reversal' AND e.event_type IN ('record_corrected','record_deleted'))
    )
)
BEGIN SELECT RAISE(ABORT, 'xp ledger source event does not match module/action'); END;

CREATE TRIGGER trg_xp_ledger_no_update
BEFORE UPDATE ON xp_ledger
BEGIN SELECT RAISE(ABORT, 'xp ledger is append-only'); END;

```

---

### B.1 Contratos que complementam o DDL

O DDL impõe FKs, `CHECK`s, índices parciais e triggers importantes, mas algumas invariantes atravessam tabelas ou dependem de relógio/algoritmo e, portanto, também precisam existir no serviço e nos testes:

1. **JSON e tempo:** validar JSON, array de dias da semana sem repetição (0–6), datas válidas e fusos IANA existentes na camada de domínio. Não confiar apenas no tipo `TEXT`.
2. **Plano proprietário:** criar `recurrence_plans` e seu plano proprietário na mesma transação. O DDL impede o tipo errado, mas a aplicação não pode deixar planos recorrentes órfãos. Ao remover/arquivar o proprietário, desativar o plano e cancelar ocorrências futuras; em exclusão de módulo, executar a ordem transacional da seção 8.4.4.
3. **Fila de Treino:** concluir/pular ocorrência, avançar `training_queue_state.next_training_day_id`, fechar a ocorrência e criar a seguinte em uma única transação. A mesma chave não avança duas vezes. Uma sessão descartada não avança a fila.
4. **Ações de notificação:** a chave idempotente é `occurrence_id + action_identifier`. Se uma ação já criou um registro, repetição retorna o resultado existente. `notification_id` nativo não substitui essa chave. O horário de disparo é `COALESCE(snooze_until, scheduled_at_utc)`; `scheduled_at_utc` permanece imutável como horário original. `delivery_attempt` conta apenas tentativas técnicas nativas; `snooze_count` conta ações da pessoa. `response_deadline_utc` é calculado como `scheduled_at_utc + response_window_minutes`, sem ser estendido pelo snooze. No MVP, `unanswered` só é aplicado a Medicamentos quando um prazo foi configurado. O serviço persiste `response_deadline_utc` na criação da ocorrência com base no valor vigente de `response_window_minutes`; a alteração posterior do plano não reescreve prazos de ocorrências existentes.
5. **Vínculos de ocorrência:** um `workout_session` associado a uma ocorrência deve pertencer ao plano de Treino que gerou aquela ocorrência; `water_log` deve apontar para o plano vinculado a `water_settings`; `medication_log` para o plano de Medicamentos; e `focus_session` para o `focus_plan` correspondente. Triggers cobrem inserção/atualização quando a integridade cabe no SQLite; o serviço repete a validação na mesma transação.
6. **Eventos:** o mapeamento permitido é `workout_session→training`, `water_log→water`, `meal_record→diet`, `medication_log→medication`, `focus_session→focus` e `cycle_entry→cycle`. Tipos `*_completed`/`*_logged`/`*_created` só podem apontar para seu registro correspondente; `record_corrected` e `record_deleted` preservam o módulo e o tipo de origem do registro corrigido.
7. **Prioridade de Medicamentos:** `recurrence_plans.priority_level` é a fonte única da ordenação do planejador. Ao criar um plano de Medicamento, o serviço usa `high` como padrão e aplica a preferência escolhida (`high`/`normal`) nessa coluna; não manter uma segunda prioridade divergente na tabela de domínio.
8. **Foco:** validar que intervalos de pausa não se sobrepõem, que no máximo uma pausa está aberta, que `ended_at` não antecede `started_at`, e que o fim não ultrapassa o instante atual. `tempo_valido` nunca pode ser negativo.
9. **XP:** gerar reversal integral uma única vez, com valor exatamente oposto ao award. O DDL bloqueia `UPDATE` em `xp_ledger`; exclusão física só é permitida no fluxo transacional explícito de exclusão de dados. A aplicação não permite awards negativos, reversals parciais ou reversals de outro reversal.
10. **Exclusão:** operar filho-antes-do-pai, removendo primeiro registros de XP que referenciam eventos (para satisfazer `ON DELETE RESTRICT`), depois eventos, registros de domínio, ocorrências, proprietário e plano recorrente.
11. **Snapshot:** correção de catálogo não muda `set_logs`, `meal_items`, `medication_logs` ou `focus_sessions`; alterações posteriores do plano geram nova revisão, não reescrita de snapshot.

## Apêndice C — Casos de aceite adicionais obrigatórios

1. Abrir o app com DB e chave presentes; validar SQLCipher, FKs e WAL antes de qualquer migration.
2. Simular DB presente/chave ausente, chave presente/DB ausente, `cipher_version` ausente e chave incorreta; nenhum caso apaga dados silenciosamente.
3. No Android, inspecionar Manifest e regras de backup cloud/device-transfer; no iOS, testar flag de exclusão no diretório do banco e arquivos WAL/SHM.
4. Exportar backup cifrado (Argon2id `19 MiB`/`2`/`1` ou fallback PBKDF2 ≥ `600.000` + AES-256-GCM + AAD), importar em instalação limpa e conferir igualdade lógica dos registros; rejeitar versão futura, senha incorreta e arquivo adulterado sem alterar o banco ativo.
5. Interromper importação durante a transação e comprovar rollback integral; após restauração válida, reagendar notificações sem duplicidade.
6. Treino A pendente: comprovar que B/C não ficam como ocorrências agendadas ativas; após A concluído/pulado, criar a próxima ocorrência correta.
7. Editar/arquivar exercício, alimento, modelo de refeição, plano de foco e medicamento já usados; confirmar que snapshots e gráficos antigos não mudam.
8. Alterar quantidade consumida de um item de refeição e recalcular com a fórmula inteira proporcional sobre o snapshot original; corrigir catálogo não altera diário antigo.
9. Marcar ocorrência como concluída antes do horário, pular e aplicar snooze duas vezes; comprovar que apenas aquela ocorrência é cancelada/reagendada.
10. Simular 35 medicamentos + 105 lembretes de água (janela inclusiva 08:00–22:00 a cada 60 min) + treino + foco; comprovar que todos os 35 medicamentos são reservados e as 15 vagas restantes vão por ordem cronológica, exibindo corretamente a cobertura de água em `WaterSettings`.
11. Reabrir Foco após `target_ends_at`; não creditar tempo automaticamente; validar opções de término e teto diário de 12 XP (60 min) somando múltiplas sessões da mesma atividade no mesmo dia.
12. Excluir uma sessão de Foco ou Treino lançada por engano e comprovar que o `xp_ledger` gera lançamento `reversal` sem apagar o histórico financeiro de XP nem permitir ganho duplicado na mesma `reward_key`.
13. Reabrir descanso de Treino após o fim; mostrar zero e não acumular tempo extra.
14. Confirmar que negar 18+ bloqueia todas as abas e que ciclo pode ser removido independentemente do restante do perfil.
15. Tentar associar `training_plans` a `recurrence_plans.module_type = 'water'` e cada outro módulo ao tipo errado; trigger deve abortar.
16. Tentar inserir uma ocorrência com `module_type` diferente do `recurrence_plan`; trigger deve abortar.
17. Tentar criar duas ocorrências de Treino com status `scheduled`; índice parcial deve rejeitar a segunda.
18. Persistir a fila de Treino, encerrar o app, reabrir e confirmar que o mesmo `next_training_day_id` permanece.
19. Criar duas sessões de Foco abertas; índice único deve rejeitar a segunda. Tentar duas pausas abertas ou sobrepostas para a mesma sessão; serviço/índice deve impedir.
20. Criar `award` de XP e tentar dois `reversal` para o mesmo award ou valor diferente do negativo exato; índice/trigger deve rejeitar.
21. Excluir um módulo que possui eventos e XP, interromper no meio do processo e confirmar rollback total e integridade de FKs.
22. Simular mudança de fuso em `device_local` e `fixed_zone`, horário DST inexistente e repetido; conferir estabilidade de `occurrence_key`.
23. Encerrar o app entre agendamento nativo e persistência de `notification_id`; após reabrir, reconciliar por `occurrence_id` e comprovar ausência de duplicidade.
24. Testar backup Android em cloud e device-to-device em fabricantes diferentes com `allowBackup=false` e exclusões por regra; nenhum DB, WAL, SHM ou SecureStore pode ser transferido.
25. Recriar o diretório do banco iOS e comprovar que `isExcludedFromBackup` é reaplicado ao novo diretório/arquivo.
