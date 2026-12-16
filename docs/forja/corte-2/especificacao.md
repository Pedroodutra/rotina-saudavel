# Especificação — Rotina Saudável PWA (corte 2)

**Data:** 16/12/2026 · **Base:** corte 1 (PR #1, já na `main`) + seções 4.4, 4.6, 4.7 e 5 do `docs/Plano_Rotina_Saudavel_v2_3.md` · **Status:** aprovada por Pedro em 16/12/2026, com o acréscimo da H15 (balanço energético estimado)

## 1. Objetivo
Completar os módulos do plano que ficaram fora do corte 1: **Alimentação (Dieta)**, **Foco**, **Ciclo menstrual** e **XP/níveis**, com a mesma arquitetura (domínio puro → dados → UI), 100% offline.

## 2. Decisões
| Tema | Decisão | Por quê |
|---|---|---|
| Navegação | 5 abas, como na seção 6.3 do plano: **Hoje · Treino · Saúde** (Água, Alimentação, Remédios) **· Foco · Perfil** (Nível/XP, Ciclo se ativado, Ajustes) | 7 abas não cabem bem num celular; o plano já previa essa organização. |
| Banco | Schema Dexie `version(2)` com tabelas novas; a versão 1 não é editada | Quem já instalou o corte 1 é migrado sem perder dados. |
| Backup | O formato continua v1. A importação aceita backups antigos sem as tabelas novas (que ficam vazias) | Um backup feito hoje continua abrindo depois da atualização. |
| Números de nutrição | Inteiros escalados (milésimos de unidade, mili-kcal, mg) e arredondamento half-up, como no plano | Evita erros de ponto flutuante ao somar e editar. |
| Ciclo | Dados cifrados como os de remédios; módulo desligado por padrão | É dado sensível (LGPD, art. 11). |
| XP retroativo | Treinos concluídos antes da atualização recebem XP uma vez, pela mesma `reward_key` | Quem já usa o app não "perde" o histórico; a `reward_key` impede crédito duplo. |

## 3. Histórias e critérios de aceite

### H10 — Alimentação
- Cadastro de alimentos próprios: nome, porção-base e unidade (`g`, `ml`, `unit`) e kcal, proteína, carboidrato e gordura por porção-base. Não há base externa.
- **Dado** 100 g = 250 kcal, **quando** registro 150 g, **então** o total é 375 kcal: `E = floor((E_base × Q + floor(Q_base/2)) / Q_base)`, a mesma fórmula para cada macronutriente.
- Cada item consumido guarda um snapshot nutricional. **Dado** que edito o alimento no catálogo, **então** o diário antigo não muda. **Quando** altero a quantidade de um item antigo, **então** o recálculo usa o snapshot, não o catálogo.
- Refeições (café da manhã, almoço, lanche, jantar ou nome livre) com vários itens; editar ou remover um item sem apagar a refeição.
- Modelos de refeição: salvar uma refeição como modelo e registrá-la de novo com um toque.
- Totais por dia e por semana da **ingestão informada**.
- Metas manuais opcionais (kcal e macros). O app **não** recomenda meta, déficit nem superávit. O gasto estimado fica na H15, separado da ingestão informada.

### H11 — Foco
- Planos de atividade: nome, duração-alvo, dias da semana e meta semanal em minutos, com revisão. Arquivar um plano não apaga o histórico.
- Iniciar, pausar, retomar e encerrar. As pausas são intervalos gravados. `tempo válido = (fim − início) − soma das pausas`.
- Só existe um cronômetro de Foco ativo ou pausado por vez.
- A sessão guarda o snapshot do nome, da duração-alvo e da revisão. Renomear o plano não altera o histórico.
- **Dado** que reabri o app depois do horário-alvo com a sessão ainda ativa, **então** o app **não** encerra sozinho e oferece: registrar até o horário-alvo, ajustar o horário final (entre o início e agora) ou descartar. A escolha fica registrada.
- Mudar de fuso não altera a duração.
- Histórico com o total por atividade e por semana, comparado com a meta semanal.

### H12 — Ciclo menstrual (opcional)
- Desligado por padrão. Ao ligar, aparece uma explicação curta e um consentimento separado, gravado com data e versão do texto.
- Registro descritivo: início do sangramento, sintomas selecionados de uma lista, energia em escala de 1 a 5 e observação livre. Tudo cifrado no aparelho.
- **Não** prevê ovulação nem fase, **não** muda treino e **não** recomenda nada.
- Excluir o ciclo apaga só os dados do ciclo e o consentimento; desligar o módulo esconde a área.

### H13 — XP e níveis
- Treino concluído e confirmado vale **40 XP**, uma vez por ocorrência (`reward_key = training:occ:<occurrenceKey>`). Pular ou descartar não dá XP.
- Foco vale **1 XP por bloco completo de 5 min** de tempo válido. Cada sessão conta no máximo até a duração-alvo, e o total é limitado a **12 XP (60 min) por atividade por dia**, somando as sessões do dia antes de dividir por 300 s.
- Água, alimentação, remédios e ciclo **não** dão XP.
- `xp_ledger` só acrescenta registros: `award` positivo e `reversal` negativo. **Quando** excluo uma sessão de treino ou de foco já premiada, **então** um estorno é lançado. A mesma `reward_key` nunca recebe dois `award`, e um `award` nunca recebe dois estornos.
- Nível: `limiar(n) = floor(100 × (n − 1)^1,5)`, com o nível 1 em 0 XP. A tela mostra o nível, o XP total e o progresso até o próximo nível.
- O nível nunca cai por inatividade e não existe sequência punitiva. A tela mostra o percentual semanal de planos cumpridos (treinos planejados + metas de foco), sem contar descanso.
- Excluir um módulo apaga também os lançamentos de XP desse módulo, na mesma transação.

### H15 — Gasto e balanço energético estimados (decisão do Pedro, muda a seção 4.4 do plano)
Esta história substitui a proibição da seção 4.4 do plano e segue a regra 7 da seção 3: toda estimativa mostra **fonte, premissas, margem de erro e versão da fórmula**.
- **Opt-in:** fica desligado até a pessoa ativar em Perfil. Ao ativar, aparece uma explicação curta e um consentimento gravado.
- **Medidas pessoais:** peso (`weight_logs`, histórico com data), altura, ano de nascimento e sexo usado na fórmula. Tudo opcional e cifrado. Sem esses dados, a estimativa não é calculada e o app mostra o que falta.
- **Gasto em repouso (REE):** Mifflin-St Jeor, `10×kg + 6,25×cm − 5×idade + 5` (sexo masculino) ou `− 161` (feminino). Margem exibida de ±10%.
- **Atividade do dia a dia (fora do treino):** a pessoa escolhe um nível, cada um com um fator: sentada a maior parte do dia (1,2), em pé ou andando (1,4) ou trabalho físico (1,6). Ela pode trocar quando quiser.
- **Gasto do treino (modelo por série):** usa todas as variáveis registradas — séries, repetições, carga, RIR e o descanso real.
  - *Tempo de trabalho* de cada série: `reps × segundos por repetição` (padrão 3 s, configurável por exercício) ou a duração registrada nos exercícios por tempo.
  - *Tempo de descanso* real: intervalo entre o fim de uma série e o registro da seguinte (pelos horários gravados), limitado a 2× o descanso planejado para não contar pausas longas; se não houver horário, usa o descanso planejado.
  - *Intensidade do trabalho*: MET da tabela própria (valores do *2024 Adult Compendium*), escolhido pelo esforço — RIR ≤ 2 ou carga ≥ 80% do melhor e1RM do exercício → vigoroso; senão moderado; aquecimento → leve. Descanso usa MET de repouso ativo (1,5).
  - `kcal = Σ (MET_segmento − 1) × peso_kg × horas_segmento` (MET líquido, para não contar o repouso duas vezes). Margem exibida de ±25%.
  - A tela do treino mostra o detalhamento: tempo de trabalho, tempo de descanso, volume (Σ carga × reps) e kcal estimadas.
  - Treino pulado ou descartado não entra.
- **Foco não gasta energia extra** (é atividade sentada) e não entra no cálculo.
- **Balanço do dia:** `ingestão informada − (REE × fator + Σ gasto líquido dos treinos)`, mostrado como faixa (mínimo–máximo pelas margens) com o rótulo "estimativa". Se faltar registro de refeições no dia, aparece "ingestão incompleta", sem tirar conclusão.
- **Calibração adaptativa (o app aprende com os seus dados):** a fórmula é só o ponto de partida. Com o tempo, o app compara o que você comeu com o que a balança mostrou e ajusta a estimativa para você.
  - *Gasto observado* numa janela de 28 dias: `ingestão média − tendência do peso (kg/dia) × ρ`, com a tendência calculada por regressão linear sobre as pesagens (a média móvel exponencial só suaviza a curva exibida), e ρ = 7.700 kcal/kg usado só como aproximação retrospectiva, com incerteza própria (faixa 5.500–9.500), nunca para prever ou prometer perda de peso.
  - *Dias válidos*: só entram dias com ingestão marcada como completa; a janela precisa de ≥ 14 dias válidos e ≥ 4 pesagens.
  - *Fator de calibração*: `k = gasto observado / gasto da fórmula`, combinado com 1 (a fórmula pura) por um peso que cresce com a quantidade e a qualidade dos dados (`w = min(1, dias válidos / 28) × fração de dias completos`), e limitado a 0,7–1,3. O gasto calibrado é `gasto da fórmula × (w·k + (1 − w))`. A margem de erro diminui conforme `w` aumenta.
  - *Coleta dinâmica*: o app diz o que falta para melhorar a estimativa, sem cobrança — por exemplo "registre o peso 2 vezes esta semana", "marque se as refeições de ontem estão completas", "faltam 6 dias válidos para a primeira calibração". Cada dia de alimentação ganha o botão "dia completo".
  - A tela mostra lado a lado: estimativa da fórmula, gasto observado, gasto calibrado, `w` (confiança) e os dados usados. Tudo recalculável e com a versão do modelo (`energy-model@1`).
- **Histórico:** gráfico simples de 7 e 30 dias com ingestão, gasto estimado e o peso registrado, para a pessoa comparar a tendência do peso com o balanço estimado. O app **não** prevê perda de peso, **não** usa a regra de 7.700 kcal/kg e **não** recomenda déficit, meta ou piso calórico.
- **Rastreabilidade:** cada estimativa diária gravada ou exportada leva a versão da fórmula (`energy-model@1`), para que uma mudança futura não reescreva o histórico em silêncio.
- **Não dá XP** e não gera alerta nem cor de "bom/ruim".
- **Texto fixo na tela:** estimativas populacionais podem errar bastante para uma pessoa; condições de saúde, gravidez/lactação ou orientação profissional prevalecem.

### H14 — Integração
- Hoje passa a mostrar o cronômetro de Foco ativo (com atalho), o total de calorias informado no dia e o nível atual.
- Ajustes: excluir por módulo ganha Alimentação, Foco e Ciclo. O backup inclui todas as tabelas novas.
- O `.ics` e os alarmes continuam cobrindo só água e remédios (Foco fica fora deste corte; dá para incluir depois).

## 4. Fora de escopo
Gasto por sensor ou relógio (Health Connect/Apple Health), base de alimentos externa (TACO, Open Food Facts), leitor de código de barras, recomendação nutricional, previsão de ciclo, bloqueio de apps no Foco, itens cosméticos, ranking ou desafios, sincronização.

## 5. Requisitos não funcionais
Os mesmos do corte 1: offline total, nenhuma rede, bundle inicial < 300 KB gzip, acessibilidade AA, domínio puro testado e CI local (`npm run ci`) verde. Os textos seguem sem culpa nem urgência.
