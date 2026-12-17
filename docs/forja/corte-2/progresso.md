# Progresso — corte 2 (branch `forja/corte-2`)

Estado em 17/12/2026: todas as tarefas GREEN e aprovadas pela Sentinela, revisão final aprovada. PR aberto.

| Tarefa | Status | Voltas de revisão | Notas |
|---|---|---|---|
| T-101 Alimentação (dados) | aprovada | 1 | |
| T-102 Foco (domínio) | aprovada | 2 | sessão vencida não grava fim futuro |
| T-103 XP (domínio) | aprovada | 1 | meta 0 = sem meta; floor |
| T-104 Gasto por série | aprovada | 1 | MET 02054/02052/02050 conferidos no Compendium 2024 |
| T-105 XP (dados e migração) | aprovada | 1 | |
| T-106 Foco (dados) | aprovada | 3 | excluir sessão recalcula o XP do dia (teste de propriedade, 300 sequências) |
| T-107 Ciclo e consentimento | aprovada | 1 | |
| T-108 Energia (dados) | aprovada | 2 | complete_profile só quando falta medida |
| T-109 Backup e exclusão | aprovada | 2 | validação por registro, limite de 50 MB |
| T-110 Tela de Alimentação | aprovada | 1 | |
| T-111 Tela de Foco | aprovada | 2 | sessão que vence com a tela aberta |
| T-112 Nível e Ciclo | aprovada | 1 + melhorias | Desfazer via `CycleRepository.restore` |
| T-113 Tela de Balanço | aprovada | 3 | `calibratedRange` no domínio |
| T-114 Hoje e Ajustes | aprovada | 2 | textos de consentimento versionados no domínio |
| T-115 Casca de 5 abas | aprovada | 1 | |
| T-116 E2E, bundle, README | pronta | — | bundle 103,9 KB gzip |
| T-117 Calibração adaptativa | aprovada | 3 | margem com t·SE e correção AR(1) |

## Testes alterados depois do RED (decisões do maestro)

- `focus-repo.test.ts` (4ce7d09): o helper do ledger ordena por `createdAtUtc`, porque os ids são UUID e a ordem era aleatória. Nenhuma asserção afrouxada.
- `energy-calibration.test.ts` (RED da T-117): referência da inclinação passou a ser OLS sobre pesagens brutas (EWMA atenuava a inclinação).
- `energy.test.tsx` (91dc576): duas expectativas fixavam `fórmula × multiplicador`; trocadas por `calibratedRange`.
- `e2e/offline.spec.ts` (T-115): só a navegação para as 5 abas (Saúde → Água), a mudança mínima prevista na D12.
- Testes de revisão (`*.review*.test.*`) da própria tarefa foram ajustados quando o comportamento pedido na volta seguinte mudou (rótulo do observado, Desfazer sem prazo).

## Decisão para confirmar com o Pedro

- **D-E5 (margem do gasto calibrado).** A spec H15 diz "a margem diminui conforme w aumenta". A implementação combina as margens: `(1−w)·margem da fórmula + w·margem do observado`. Ela só diminui quando o gasto observado é mais preciso que a fórmula; se as pesagens forem ruidosas, a margem cresce, o que é o comportamento honesto.

## Pendências conhecidas (fora do corte)

- Descanso planejado vem do plano atual, não de um snapshot da sessão (editar o plano muda o gasto de treinos antigos).
- Tabelas do corte 2 sem validação por registro na importação: xpLedger, foco e alimentação.
- Atalhos "Abrir Foco"/"Abrir treino" no Hoje não levam o foco do teclado para a aba de destino.
- Sem tela para excluir uma sessão de treino (o estorno de XP existe só na camada de dados).
- XP retroativo de backup antigo usa o fuso do aparelho.
