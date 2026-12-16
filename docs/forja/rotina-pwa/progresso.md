# Progresso da forja — rotina-pwa
Branch: forja/rotina-pwa

| Tarefa | Status | Testes | Voltas de revisão |
|---|---|---|---|
| T-001 | concluída (95be9cc) | src/domain/water.test.ts (51) | 0 |
| T-004 | concluída (1402026) | src/domain/training/queue.test.ts, sets.test.ts (76) | 0 |
| T-006 | concluída (d93756b) | src/domain/backup.test.ts (46) | 1 (teto de iterações PBKDF2) |
| T-002, T-003, T-005 | RED em andamento | | |

## Pendências da revisão para tarefas seguintes
- T-011: `waterWindowTimes` lança erro com janela inválida; validar antes de mostrar "N lembretes/dia".
- T-008: conferir `plan.id === state.planId` ao usar a fila; decidir se depois de concluir o treino de hoje a próxima sessão é projetada a partir de amanhã.
- T-009: validar forma do payload decifrado antes de abrir a transação.
- T-013: erros de `deriveKey` podem chegar como DOMException; tratar como erro genérico.
