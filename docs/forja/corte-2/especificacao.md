# Especificação — Rotina Saudável PWA (corte 2)

**Data:** 16/12/2026 · **Base:** corte 1 (PR #1, já na `main`) + seções 4.4, 4.6, 4.7 e 5 do `docs/Plano_Rotina_Saudavel_v2_3.md` · **Status:** aguardando aprovação (Portão 1)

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
- Metas manuais opcionais (kcal e macros). O app **não** recomenda meta, déficit, superávit nem TMB/TDEE e **não** soma "calorias queimadas".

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

### H14 — Integração
- Hoje passa a mostrar o cronômetro de Foco ativo (com atalho), o total de calorias informado no dia e o nível atual.
- Ajustes: excluir por módulo ganha Alimentação, Foco e Ciclo. O backup inclui todas as tabelas novas.
- O `.ics` e os alarmes continuam cobrindo só água e remédios (Foco fica fora deste corte; dá para incluir depois).

## 4. Fora de escopo
Base de alimentos externa (TACO, Open Food Facts), leitor de código de barras, recomendação nutricional, previsão de ciclo, bloqueio de apps no Foco, itens cosméticos, ranking ou desafios, sincronização.

## 5. Requisitos não funcionais
Os mesmos do corte 1: offline total, nenhuma rede, bundle inicial < 300 KB gzip, acessibilidade AA, domínio puro testado e CI local (`npm run ci`) verde. Os textos seguem sem culpa nem urgência.
