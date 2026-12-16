# Progresso da forja — rotina-pwa
Branch: forja/rotina-pwa

| Tarefa | Status | Testes | Voltas de revisão |
|---|---|---|---|
| T-001 | concluída (95be9cc) | src/domain/water.test.ts (51) | 0 |
| T-004 | concluída (1402026) | src/domain/training/queue.test.ts, sets.test.ts (76) | 0 |
| T-006 | concluída (d93756b) | src/domain/backup.test.ts (46) | 1 (teto de iterações PBKDF2) |
| T-002 | concluída (07a599a) | recurrence/time (+review) | 1 (horário repetido) |
| T-003 | concluída (51f258e) | medication/today | 0 |
| T-005 | concluída (06f4c11) | ics/alarm (+review) | 1 (UNTIL, endDate, validação) |
| T-007 | concluída (440aeb8) | field-cipher, profile/water/medication-repo | 0 |
| T-008 | concluída (e54c05f) | training-repo, seed | 0 |
| T-009 | concluída | backup-service, delete-service | 0 (1 ajuste de teste) |
| T-010 | concluída | app, today, update-banner | 0 |

## Pendências da revisão para tarefas seguintes
- T-011: `waterWindowTimes` lança erro com janela inválida; validar antes de mostrar "N lembretes/dia".
- T-008: conferir `plan.id === state.planId` ao usar a fila; decidir se depois de concluir o treino de hoje a próxima sessão é projetada a partir de amanhã.
- T-009: validar forma do payload decifrado antes de abrir a transação.
- T-013: erros de `deriveKey` podem chegar como DOMException; tratar como erro genérico.
- T-012: chamar `ensureCatalog` ao abrir Treino (catálogo nunca é semeado hoje; exclusão do módulo apaga builtIn).
- T-013: após "excluir tudo", recarregar a página para reiniciar a FieldCipher (chave antiga em memória).
- T-011/T-010: `aria-label` com nome e horário nos botões Tomei/Não tomei.
