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
| T-009 | concluída (50de96e) | backup-service, delete-service | 0 (1 ajuste de teste) |
| T-010 | concluída (22608a2) | app, today, update-banner | 0 |
| T-011 | concluída (14ed2aa, 9bf7548) | water, medications (+review) | 1 (remover datas ao editar) |
| T-012 | concluída (a4d04a4) | training | 0 |
| T-013 | concluída (f12aaad, 3f30f52) | settings (+review) | 0 (+Compartilhar em 2 toques no iPhone) |
| T-014 | concluída (ae90f9a) | e2e/offline.spec.ts | 0 |
| Revisão final | aprovada | 678 testes + e2e offline | — |

## Pendências conhecidas (não bloqueiam)
- Duas abas abertas + "Excluir tudo": a outra aba mantém a chave antiga em memória.
- Depois de importar backup, o portão 18+ só é reavaliado na próxima abertura.
- Validar em aparelho real: UID do .ics substituindo eventos, intent SET_ALARM, Atalho do iPhone, Compartilhar → Drive.
