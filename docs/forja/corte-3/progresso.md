# Progresso — corte 3 (branch `forja/corte-3`)

Especificação aprovada pelo Pedro em 17/12/2026 (PORTÃO 1). Plano: `plano.md` (30 tarefas, andaime em be9b3e1).

| Tarefa | Status | Voltas de revisão | Notas |
|---|---|---|---|

## Testes alterados depois do RED (decisões do maestro)

- **D3-1 (maestro, 17/12/2026):** `src/data/xp-migration.test.ts:97` passa de `db.verno === 2` para `3`. A asserção fixava a versão do schema, não um comportamento; o v3 só acrescenta tabelas. Alternativa (banco separado) perdia a atomicidade do backup e do "Já comi". Única mudança permitida nesse arquivo.
