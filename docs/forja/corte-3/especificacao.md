# Corte 3 — Tudo pronto para montar

Princípio do Pedro: **o app já traz as peças, a pessoa só monta.** Nada de digitar alimento, exercício ou treino do zero quando dá para escolher numa lista.

## H16. Catálogo de alimentos pronto (TACO)

- O app vem com os **597 alimentos da TACO** (4ª ed., NEPA/UNICAMP, 2011), todos por 100 g (ou 100 ml), com kcal, proteína, carboidrato, gordura, fibra e sódio. A fonte aparece na tela: "Fonte: TACO/NEPA-UNICAMP". A licença permite reprodução com citação da fonte.
- Ao registrar uma refeição, a pessoa **busca** ("arroz") e escolhe, por exemplo, "Arroz, tipo 1, cozido". Depois digita a quantidade em gramas e vê na hora kcal e macros daquela porção.
- A busca ignora acento e maiúscula e acha por pedaço de palavra ("feij" acha "Feijão, carioca, cozido"). Os alimentos usados recentemente aparecem primeiro.
- Valores "Tr" (traço) contam como 0. Alimento sem kcal na TACO não entra na lista.
- Cadastrar alimento próprio continua possível, mas como opção secundária ("Não achei o alimento").
- Os dados vão dentro do app (funciona offline), carregados só quando a tela de Alimentação abre, para não pesar na abertura.

Aceite: Dado o app recém-instalado e offline, quando busco "arroz" e escolho "Arroz, tipo 1, cozido" com 100 g, então vejo 128 kcal, 2,5 g de proteína, 28,1 g de carboidrato e 0,2 g de gordura, e a refeição é gravada com esses valores.

## H17. Cadastro inicial completo e Balanço já ligado

- Depois do portão 18+, o primeiro uso pergunta: **altura, ano de nascimento, peso, sexo usado na fórmula e nível de atividade do dia a dia**. É uma tela por vez, com "Pular" em cada uma.
- Em seguida, uma tela explica o Balanço (estimativa, de onde vem, dados só no aparelho) e mostra o consentimento, com o botão **"Ligar o Balanço"** já em destaque. O consentimento continua explícito, porque são dados de saúde (LGPD). Quem aceitar já começa com o Balanço ligado e as medidas gravadas.
- Quem já usa o app (atualização) não vê o fluxo inteiro: vê um cartão em Hoje, "Complete suas medidas para ligar o Balanço", que abre o mesmo fluxo.

Aceite: Dado um app novo, quando preencho as 5 medidas e toco "Ligar o Balanço", então Perfil → Balanço já existe e mostra a estimativa do dia sem pedir mais nada.

## H18. Assistente de criação de treino

- Quando não há plano de treino, a aba Treino abre o assistente em vez de uma tela vazia. Hoje também mostra um atalho para ele.
- Os passos:
  1. **Divisão**: Corpo inteiro, AB (superior/inferior), ABC, ABCD, ABCDE, Push/Pull/Legs.
  2. **Quantas vezes por semana** (2 a 7) e **quais dias** (seg…dom). O app sugere dias espaçados, e a pessoa pode trocar.
  3. **Cada dia (A, B, C…)**: o app já preenche os grupos musculares da divisão. No ABC, por exemplo: A = peito e tríceps, B = costas e bíceps, C = pernas e ombros. A pessoa pode trocar os grupos com toques.
  4. **Exercícios de cada dia**: o app sugere de 4 a 6 exercícios do catálogo para os grupos escolhidos, cada um com séries, repetições e descanso padrão (ex.: 3 × 10, 90 s). A pessoa troca um exercício por outro do mesmo grupo, remove, acrescenta pela busca e ajusta séries, repetições e descanso.
  5. **Confirmação**: um resumo do que foi escolhido, com "Criar treino". Não há campo novo para digitar.
- Os valores padrão são um ponto de partida genérico e aparecem como "padrão, ajuste como quiser". Não são prescrição.
- O treino criado é um plano normal: dá para editar depois, como hoje.

Aceite: Dado nenhum plano, quando escolho ABC, 3 vezes (seg/qua/sex) e confirmo as sugestões sem mudar nada, então tenho um plano com 3 dias e exercícios do catálogo, e a fila começa no dia A.

## H19. Catálogo de exercícios ampliado

- O catálogo passa de 12 para **cerca de 100 exercícios**. Eles cobrem peito, costas, ombros, bíceps, tríceps, pernas (quadríceps, posteriores, glúteos, panturrilha) e abdômen, com variações de equipamento (peso livre, máquina, cabo, peso do corpo, elástico).
- Cada exercício tem nome, instrução curta escrita para este app (texto original, sem copiar bases de terceiros), grupo principal, equipamento, tipo de registro (carga × reps, reps, tempo), incremento de carga e segundos por repetição.
- Busca e filtro por grupo e equipamento. Criar exercício próprio continua possível como opção secundária.
- Os exercícios novos entram para quem já tem o app sem duplicar (ids estáveis, mesmo mecanismo do `ensureCatalog`).

## Fora deste corte

- Fotos ou vídeos dos exercícios.
- Leitura de código de barras e alimentos industrializados por marca (a TACO não tem).
- Sugestão automática de quantidades de comida ou de metas.

## Requisitos não funcionais

- Continua 100% offline e sem nenhuma requisição de rede.
- O bundle inicial continua ≤ 300 KB gzip, e o catálogo de alimentos é carregado sob demanda.
- Os testes antigos não são editados, e os e2e continuam passando.
