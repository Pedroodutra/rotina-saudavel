# Progresso — corte 3 (branch `forja/corte-3`)

Especificação aprovada pelo Pedro em 17/12/2026 (PORTÃO 1). Plano: `plano.md` (30 tarefas, andaime em be9b3e1).

| Tarefa | Status | Voltas de revisão | Notas |
|---|---|---|---|
| T-301 Asset TACO | aprovada | 1 | 591 alimentos, 12,4 KB gzip, fonte e licença citadas |
| T-302 Schema v3 | aprovada | 1 | D3-1; fila de eventos limpa após a transação principal |
| T-303 Catálogo de alimentos (domínio) | aprovada | 1 | `searchFoods('')` = [] (recentes vêm de `recentRefs` no T-306) |
| T-307 Cadastro inicial (domínio e dados) | aprovada | 1 | cifra fora da transação |
| T-309 Exercícios ampliados | aprovada | 1 | 108 novos, 120 no total |
| T-312 Execução (domínio) | aprovada | 1 | |
| T-317 Refeições com horário e .ics | aprovada | 1 | 3 VALARM (15/5/0) |

## Testes alterados depois do RED (decisões do maestro)

- **D3-1 (maestro, 17/12/2026):** `src/data/xp-migration.test.ts:97` passa de `db.verno === 2` para `3`. A asserção fixava a versão do schema, não um comportamento; o v3 só acrescenta tabelas. Alternativa (banco separado) perdia a atomicidade do backup e do "Já comi". Única mudança permitida nesse arquivo.

## Para as próximas tarefas (sugestões da Sentinela, onda 1)

- T-313/T-314: não oferecer como destino de extra um treino que já tem o mesmo exercício (senão as séries contam duas vezes).
- T-319/T-321: refeição adiada mostra o horário novo (`dueAtUtc`), não o do plano.
- T-328: se "apagar tudo" falhar só na fila de eventos, a tela oferece "tentar de novo".
