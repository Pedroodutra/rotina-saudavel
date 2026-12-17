# Progresso — corte 3 (branch `forja/corte-3`)

Estado em 17/12/2026: todas as 30 tarefas aprovadas, revisão final corrigida (água da notificação aparece nas telas abertas), CI local verde (3.213 testes, 3 e2e, 143,3 KB gzip). PR aberto.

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
| T-304 Medidas caseiras | aprovada | 1 | ~200 alimentos + 15 grupos, tudo aproximado |
| T-308 Cadastro inicial (tela) | aprovada | 1 | consentimento explícito |
| T-310 Assistente de treino (domínio) | aprovada | 1 | |
| T-313 Execução (dados) | aprovada | 1 | descanso real no gasto |
| T-318 Refeições com horário (dados) | aprovada | 1 | |
| T-322 SW injectManifest | aprovada | 1 | BASE_PATH conferido, prompt mantido |
| T-305 Catálogo sob demanda | aprovada | 1 | chunk TACO 12,7 KB gzip, precacheado |
| T-311 Assistente (tela) | aprovada | 2 | limites 1–20 séries, 1–100 reps, 1–600 s |
| T-315 Pesagem com condição | aprovada | 2 | teto do descanso; `dataNeeds` só com comparáveis |
| T-319 Resumo do dia | aprovada | 2 | remédio respondido sai de "Faltam" |
| T-306 Busca de alimentos e porção | aprovada | 2 | lista "Alimentos recentes" |
| T-314 Execução na academia | aprovada | 2 | Reiniciar grava padrão da sessão |
| T-323 Fila e conteúdo da notificação | aprovada | 2 | consolidação numa transação |
| T-326 Evolução (domínio e dados) | aprovada | 2 | Epley e1rm-epley@1 ±10% |
| T-316 Fim do treino (tela) | aprovada | 2 | prop `postWorkout` |
| T-320 Horários das refeições (tela) | aprovada | 2 | ≤3 lembretes também no repositório |
| T-324 Ponte página ↔ SW | aprovada | 2 | `rotina:open` com aba aberta; fallback em Água |
| T-327 Evolução (tela) | aprovada | 2 | botão abaixo dos segmentos |
| T-321 Painel Hoje e refeição no treino | aprovada | 2 | janela ±60 min recalculada a cada minuto |
| T-325 Água na barra de notificações | aprovada | 2 | "Tirar da barra" desliga |
| T-328 Ajustes do corte 3 | aprovada | 2 | privacidade refaz a notificação na hora |
| T-329 Casca e Hoje | aprovada | 2 | "pendente com Balanço ligado" = concluído |
| T-330 e2e offline do corte 3, bundle, README | aprovada | 2 | 3 e2e; notificação testada de verdade; 143,1 KB gzip |

## Testes alterados depois do RED (decisões do maestro)

- **D3-1 (maestro, 17/12/2026):** `src/data/xp-migration.test.ts:97` passa de `db.verno === 2` para `3`. A asserção fixava a versão do schema, não um comportamento; o v3 só acrescenta tabelas. Alternativa (banco separado) perdia a atomicidade do backup e do "Já comi". Única mudança permitida nesse arquivo.
- **Maestro, onda 4:** `src/ui/screens/training.cut3.test.tsx` linhas 289 e 417: `orderBy('setIndex')` (campo sem índice, lançava SchemaError com qualquer implementação) trocado por `toCollection().sortBy('setIndex')`. Mesma asserção.
- **Maestro, onda 7 (T-329):** `e2e/offline.spec.ts` ganhou o passo 3b, que pula o cadastro inicial ("Pular" até "Agora não") antes de percorrer as abas. O cadastro do H17 aparece no primeiro uso, no lugar de Hoje. Nenhuma asserção mudou.

## Para as próximas tarefas (sugestões da Sentinela, onda 1)

- T-313/T-314: não oferecer como destino de extra um treino que já tem o mesmo exercício (senão as séries contam duas vezes).
- T-319/T-321: refeição adiada mostra o horário novo (`dueAtUtc`), não o do plano.
- T-328: se "apagar tudo" falhar só na fila de eventos, a tela oferece "tentar de novo".

## Sugestões da Sentinela (onda 2)

- T-314/T-315: limitar o descanso real no gasto a `min(real, max(2 × (planejado + acréscimos), 300 s))` (esquecer o cronômetro 40 min inflava ~26 kcal).
- T-314: "Registrar série" chama `finishRest` antes de `startRestAfterSet`; "mudar o valor" na 1ª série vira padrão da sessão; validar `plannedSeconds` inteiro > 0.
- T-329: gravar `setupStatus` na mesma transação do `enableWithMeasures` (evita consentimento duplicado).
- T-320: validar quantidade > 0 dos itens planejados e no máximo 3 lembretes.
- T-311: não deixar o mesmo exercício duas vezes no mesmo treino.

## Sugestões da Sentinela (onda 3)

- Descanso mínimo do assistente é 1 s (bi-set com 0 s não é possível); rever se o Pedro pedir.
- Duas pesagens no mesmo dia em condições diferentes: só a última entra na calibração.
- `energy.ts:413`: descanso planejado do exercício NaN sem campos na série ainda vira NaN.

## Onda 4: revisão

- Corrigido: foco ao concluir o treino (painel "Você não fez" ou "Próxima sessão"), rótulo "Mudar o descanso" a partir da 2ª série, fuso validado na fila e descarte após 5 falhas, anúncio só da energia com atraso na porção.
- Limitação conhecida (maestro manteve o teste da T-312): "Reiniciar" o cronômetro conta o descanso real a partir do reinício; o tempo antes do reinício não entra.
- Re-revisão das correções da onda 4 entra na revisão da onda 5.

## Para as ondas 6–8 (Sentinela, revisão da onda 5)

- T-321: tirar SCAFFOLD de `day-summary-panel` e `meal-adjust`; refeição adiada com `dueAtUtc`; foco ao abrir e fechar `MealAdjust`.
- T-325: `notificationSupport`, permissão só em toque, `showDayNotification`; iPhone (`no_actions`) mostra texto e atalho; 2 botões configuráveis (+250/+500); explicar os limites.
- T-328: pesagem "sempre / semanal / nunca"; dias seguidos desligados por padrão; privacidade da notificação ligada por padrão; `.ics` das refeições com 3 lembretes e "exporte de novo"; "tentar de novo" se a fila falhar ao apagar tudo.
- T-329: `startDayNotificationSync` ao abrir; `?abrir=agua` e mensagem `rotina:open` → Saúde/Água; `postWorkout` no `TrainingScreen`; `setupStatus` na mesma transação do `enableWithMeasures`; `ensureFullCatalog` ao abrir; `app*`/`today*` antigos verdes.
