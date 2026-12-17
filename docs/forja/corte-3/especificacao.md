# Corte 3 — Tudo pronto para montar

Princípio do Pedro: **o app já traz as peças, a pessoa só monta.** Nada de digitar alimento, exercício ou treino do zero quando dá para escolher numa lista.

## H16. Catálogo de alimentos pronto (TACO)

- O app vem com os **597 alimentos da TACO** (4ª ed., NEPA/UNICAMP, 2011), todos por 100 g (ou 100 ml), com kcal, proteína, carboidrato, gordura, fibra e sódio. A fonte aparece na tela: "Fonte: TACO/NEPA-UNICAMP". A licença permite reprodução com citação da fonte.
- Ao registrar uma refeição, a pessoa **busca** ("arroz") e escolhe, por exemplo, "Arroz, tipo 1, cozido". Depois digita a quantidade em gramas e vê na hora kcal e macros daquela porção.
- A busca ignora acento e maiúscula e acha por pedaço de palavra ("feij" acha "Feijão, carioca, cozido"). Os alimentos usados recentemente aparecem primeiro.
- **Unidade de medida coerente**: cada alimento vem com a unidade que faz sentido, e a pessoa sempre pode trocar.
  - Ovo, pão francês, banana, maçã e outros alimentos contados aparecem em **unidade** (ex.: 1 ovo ≈ 50 g).
  - Arroz, feijão e carnes aparecem em **gramas**, com medidas caseiras opcionais (colher de sopa, concha, escumadeira, fatia, xícara).
  - Leite e sucos aparecem em **ml**, com copo e xícara.
  - Cada medida mostra quanto pesa ("1 unidade ≈ 50 g"). A pessoa pode ajustar esse peso para o que costuma comer (ex.: o ovo dela tem 60 g), e o ajuste fica salvo para aquele alimento.
  - Os pesos das medidas são médias aproximadas, escritas para este app e marcadas como "aproximado". O cálculo usa sempre gramas: 2 ovos × 60 g = 120 g → nutrientes da TACO para 120 g.
- Valores "Tr" (traço) contam como 0. Alimento sem kcal na TACO não entra na lista.
- Cadastrar alimento próprio continua possível, mas como opção secundária ("Não achei o alimento").
- Os dados vão dentro do app (funciona offline), carregados só quando a tela de Alimentação abre, para não pesar na abertura.

Aceite: Dado "Ovo, de galinha, inteiro, cozido", quando registro 2 unidades com a unidade ajustada para 60 g, então a refeição grava 120 g e os nutrientes de 120 g.

Aceite: Dado o app recém-instalado e offline, quando busco "arroz" e escolho "Arroz, tipo 1, cozido" com 100 g, então vejo 128 kcal, 2,5 g de proteína, 28,1 g de carboidrato e 0,2 g de gordura, e a refeição é gravada com esses valores.

## H17. Cadastro inicial completo e Balanço já ligado

- Depois do portão 18+, o primeiro uso pergunta: **altura, ano de nascimento, peso, sexo usado na fórmula e nível de atividade do dia a dia**. É uma tela por vez, com "Pular" em cada uma.
- Em seguida, uma tela explica o Balanço (estimativa, de onde vem, dados só no aparelho) e mostra o consentimento, com o botão **"Ligar o Balanço"** já em destaque. O consentimento continua explícito, porque são dados de saúde (LGPD). Quem aceitar já começa com o Balanço ligado e as medidas gravadas.
- Quem já usa o app (atualização) não vê o fluxo inteiro: vê um cartão em Hoje, "Complete suas medidas para ligar o Balanço", que abre o mesmo fluxo.

Aceite: Dado um app novo, quando preencho as 5 medidas e toco "Ligar o Balanço", então Perfil → Balanço já existe e mostra a estimativa do dia sem pedir mais nada.

## H18. Assistente de criação de treino

- Quando não há plano de treino, a aba Treino abre o assistente em vez de uma tela vazia. Hoje também mostra um atalho para ele.
- Os passos (na ordem pedida pelo Pedro):
  1. **Quantas vezes por semana** (2 a 7) e **quais dias** (seg…dom). Exemplo: 5 vezes, de segunda a sexta.
  2. **Divisão**: quantos treinos diferentes (A; AB; ABC; ABCD; ABCDE). Os treinos se revezam nos dias marcados, e **a sequência só avança quando a pessoa confirma que fez**. Se o A não foi feito na segunda, o A aparece de novo na terça. Com ABC em 5 dias, a sequência é A, B, C, A, B, e a semana seguinte continua de onde parou (a fila de treino que já existe).
  3. **Cada treino (A, B, C…)**: a pessoa escolhe **os grupamentos** daquele treino. Pode marcar um atalho amplo, **Superiores** (peito, costas, ombros, bíceps, tríceps) ou **Inferiores** (quadríceps, posteriores, glúteos, panturrilha), ou marcar grupos específicos. Abdômen é um grupo à parte.
  4. **Exercícios do treino**: a lista mostra **só os exercícios dos grupamentos escolhidos**, separados por grupo, com busca e filtro de equipamento. A pessoa toca para incluir, e cada exercício entra com séries, repetições e descanso padrão (ex.: 3 × 10, 90 s), que podem ser ajustados. Um botão "Sugerir" preenche 1 ou 2 exercícios por grupo para quem não quer escolher.
  5. **Confirmação**: um resumo de cada treino com os dias da semana, e o botão "Criar treino". Nenhum campo novo para digitar.
- Os valores padrão são um ponto de partida genérico e aparecem como "padrão, ajuste como quiser". Não são prescrição.
- O treino criado é um plano normal: dá para editar depois, como hoje.

Aceite: Dado nenhum plano, quando marco 5 vezes (seg a sex), escolho ABC, no A marco Peito e Tríceps e a lista mostra só exercícios de peito e tríceps, e confirmo, então tenho um plano com A, B e C em seg–sex, e a fila começa no A.

## H20. Execução do treino na academia

- **Iniciar o treino do dia** (ex.: "Iniciar treino A") abre a lista de exercícios daquele treino, com séries, repetições e descanso planejados.
- **Qualquer ordem**: a pessoa toca em qualquer exercício para começar por ele (a academia nem sempre deixa seguir a ordem planejada). Os feitos ficam marcados, e os que faltam continuam na lista.
- **Registrar a série depois de fazer**: a pessoa faz a série e informa as repetições e a carga (já vêm preenchidas com o planejado ou com a última vez). Ao salvar, **abre o cronômetro de descanso**.
- **Cronômetro de descanso**:
  - Na primeira série da sessão, ele pergunta "Quanto tempo descansar?", já com o descanso planejado (ex.: 1:30). O valor escolhido **vira o padrão da sessão** para as séries seguintes.
  - Dá para **pausar**, **retomar**, **mudar o valor e reiniciar** e tocar em **"+30 s"** (1:30 vira 2:00).
  - Tudo é registrado: o descanso planejado, o tempo efetivamente descansado e os acréscimos. O gasto por série (D-E1) usa o descanso real.
- **Exercícios que ficaram faltando**: ao concluir o treino com exercícios não feitos, o app mostra "Você não fez: X, Y. Quer passar para outro treino deste ciclo?" e lista os próximos treinos do ciclo atual (ex.: B ou C).
  - A pessoa escolhe para onde vai cada um, ou "não passar".
  - Um exercício passado aparece como **"extra deste ciclo"** no treino escolhido.
  - Ele **nunca** volta para o mesmo treino (não repete A) e **não passa para o próximo ciclo**: quando o A começa de novo, os extras não feitos somem, e o registro de que ficaram para trás continua no histórico.

Aceite: Dado o treino A com 5 exercícios, quando faço 3, concluo e passo os outros 2 para o C, então o B aparece normal, o C aparece com os 2 extras, e no próximo A eles não aparecem.

Aceite: Dado o descanso padrão de 1:30, quando toco "+30 s", então o cronômetro mostra 2:00, e o registro da série guarda 120 s de descanso.

## H19. Catálogo de exercícios ampliado

- O catálogo passa de 12 para **cerca de 120 exercícios**, com muitas opções tanto para superiores quanto para inferiores. Eles cobrem peito, costas, ombros, bíceps, tríceps, pernas (quadríceps, posteriores, glúteos, panturrilha) e abdômen, com variações de equipamento (peso livre, máquina, cabo, peso do corpo, elástico).
- Cada exercício tem nome, instrução curta escrita para este app (texto original, sem copiar bases de terceiros), grupo principal, equipamento, tipo de registro (carga × reps, reps, tempo), incremento de carga e segundos por repetição.
- Busca e filtro por grupo e equipamento. Criar exercício próprio continua possível como opção secundária.
- Os exercícios novos entram para quem já tem o app sem duplicar (ids estáveis, mesmo mecanismo do `ensureCatalog`).

## H21. Água pela barra de notificações (Android)

- Em Água → "Mostrar na barra de notificações", o app pede a permissão de notificação e mostra uma notificação fixa no topo com o total do dia: "Água hoje: 1.250 de 2.000 ml".
- A notificação tem **dois botões de quantidade**, que a pessoa escolhe em Água (padrão: "+250 ml" e "+500 ml"). Tocar num botão **registra a água sem abrir o app**, e a notificação se atualiza com o novo total. Tocar no texto abre o app em Água.
- Funciona offline: é uma notificação local do próprio app, sem servidor.
- Limitações da plataforma (o app é uma PWA):
  - O Android permite no máximo **2 botões** e não aceita digitar um valor dentro da notificação. Para outra quantidade, toca-se na notificação e o app abre em Água.
  - A pessoa consegue dispensar a notificação arrastando-a. Ela volta na próxima vez que o app for aberto, ou ao tocar em "Mostrar na barra" de novo.
  - Na virada do dia, o total só é atualizado no próximo toque ou na próxima abertura. O primeiro toque do dia já conta no dia novo.
  - No iPhone, notificações de PWA não têm botões, então essa parte vale só para o Android. No iPhone fica o atalho na tela de início.

Aceite: Dado a notificação ligada com total de 1.250 ml, quando toco "+250 ml" sem abrir o app, então a água do dia passa a 1.500 ml no app e a notificação mostra 1.500.

## H22. Notificação que acompanha o dia (água e refeições)

- A notificação de H21 alterna o conteúdo conforme o que vem a seguir no dia. Fora de janelas de refeição mostra a água. Quando uma refeição cadastrada está a até 15 minutos, mostra "Almoço às 12:30" com os botões "Já comi" e "Mais tarde" (adiar 30 min).
- O tom é sempre singelo: sem som, sem vibração e sem repetir, a não ser nos avisos de horário abaixo.
- Avisos de horário (15, 10 ou 5 minutos antes, a pessoa escolhe um): vêm pelo alarme do Calendário (`.ics`, já existente), porque com o app fechado e sem servidor uma PWA não consegue disparar notificação em hora marcada. A API que faria isso no Chrome (Notification Triggers) foi abandonada.
- Por isso a troca água → refeição acontece quando o app é aberto ou quando um botão da notificação é tocado. O texto deixa claro: "atualizado às 11:50".
- Tela de bloqueio: a notificação aparece lá se o Android estiver configurado para mostrar notificações na tela bloqueada. O app explica o caminho em Ajustes e oferece a opção "esconder detalhes na tela bloqueada" (mostra só "Rotina", sem quantidades), ligada por padrão para proteger a privacidade.

- Cada refeição e remédio escolhe como avisar: **Aviso discreto** (padrão, pelo Calendário) ou **Alarme que toca** (pelo Relógio, com soneca).
  - Aviso discreto: ao cadastrar o horário, o app já cria 3 lembretes no mesmo evento (padrão: 15 min antes, 5 min antes e na hora; ajustáveis). O Calendário mostra notificações silenciosas na hora certa, offline e na tela bloqueada, sem tocar.
  - O app não consegue desligar um alarme do Relógio sozinho antes de tocar (ficaria dormindo e sem servidor), por isso o aviso discreto vem do Calendário e não de um alarme desativado.
  - Alarme: um toque em "Criar alarme" abre o relógio do celular já com a hora (ex.: 12:15) e o nome ("Almoço em 15 min"). No Android usa o mesmo link de alarme dos Remédios; no iPhone, o Atalho "Rotina Criar Alarme". Os dias da semana são marcados no próprio relógio, porque o link não consegue enviá-los.
  - Calendário: o `.ics` com repetição por dias da semana, como hoje.
  - "Criar todos os alarmes do dia" percorre a lista, um alarme por vez, e marca no app quais já foram criados.

Aceite: Dado almoço cadastrado às 12:30 e aviso de 15 min, quando abro o app às 12:16, então a notificação passa a mostrar "Almoço às 12:30" com "Já comi" e "Mais tarde"; e o `.ics` exportado tem lembretes às 12:15, 12:25 e 12:30.

## H23. Resumo do dia (o que falta hoje)

- No topo da aba Hoje, um painel "Hoje" lista o que está pendente e o que já foi feito: água (1.250/2.000 ml), refeições (2 de 4), remédios (1 de 2), treino (A pendente). Tocar num item leva à tela dele.
- A notificação usa o mesmo resumo quando não há refeição próxima: "Faltam: 750 ml de água · jantar · treino A".
- Dias seguidos: contador opcional ("12 dias com o dia registrado"), desligado por padrão. Um dia sem registro nunca zera nem gera mensagem de culpa; o contador só mostra a sequência atual e a melhor.
- Durante o treino, as refeições do horário podem ser ajustadas sem sair da execução:
  - "Deixar para depois": adia a refeição para o fim do treino (ou +30/+60 min).
  - "Juntar com a próxima": soma os itens planejados das duas refeições numa só, e o registro guarda que foram juntadas.

Aceite: Dado treino A em andamento às 12:20 e almoço às 12:30, quando toco "Deixar para depois", então o almoço passa para o horário do fim do treino e o painel mostra "Almoço · depois do treino". Dado lanche e jantar planejados, quando toco "Juntar com a próxima" no lanche, então resta uma refeição "Jantar (com lanche)" com os itens das duas.

## H24. Fim do treino: água e pesagem

- Ao concluir o treino, uma tela curta pergunta, ambas com "Pular":
  1. "Quanto de água você bebeu no treino?" com atalhos 250 ml, 500 ml, 750 ml, 1 L e campo livre. Soma na água do dia.
  2. "Você se pesou hoje?" com campo de peso e uma escolha simples de condição: "em jejum", "depois do treino", "outro horário". A condição fica guardada porque o peso varia com hidratação e horário.
- As pesagens entram no mesmo registro de peso que calibra o Balanço (corte 2). Só pesagens na mesma condição são comparadas entre si na calibração, para a margem não encolher com dados inconsistentes (ligado a D-E5).
- A pergunta de pesagem pode ser desligada em Ajustes ou limitada a "uma vez por semana".

Aceite: Dado água do dia 1.000 ml, quando concluo o treino e escolho 500 ml, então a água do dia passa a 1.500 ml. Dado que informo 78,4 kg "depois do treino", então a pesagem aparece no histórico com essa condição.

## H25. Evolução (ver o progresso, sem julgamento)

- Uma área "Evolução" em Perfil, separada em partes independentes:
  - **Força**: por exercício, a melhor carga × repetições ao longo do tempo e a força estimada (1RM com fórmula, margem e versão indicadas).
  - **Peso**: linha das pesagens, separada por condição, com média móvel de 7 dias para suavizar o sobe-e-desce.
  - **Constância**: treinos feitos por semana e água média.
- Os textos só descrevem, nunca julgam: "sua carga no supino subiu de 40 para 50 kg em 8 semanas". Nada de "bom", "ruim", cores de alerta, metas ou previsões.
- Um lembrete fixo explica que peso subindo com força subindo pode ser ganho de músculo, e que a balança é só um ponto de avaliação.
- A pessoa pode esconder qualquer parte (ex.: esconder o Peso e ver só a Força).

Aceite: Dado supino com 40 kg × 10 em 01/10 e 50 kg × 8 em 26/11, quando abro Evolução → Força → Supino, então vejo as duas marcas, a força estimada de cada uma com a fórmula indicada e a frase descritiva, sem nenhum adjetivo de avaliação.

## Próximo corte (4): identidade visual

Feito só depois que H16 a H25 estiverem implementados e testados.

- Pesquisar os padrões de apps de treino, dieta e água (navegação, cartões, gráficos, feedback de toque) e aplicar os que funcionam, com desenho próprio: sem copiar logotipo, ícones, ilustrações ou mascote de outro app.
- Cor por área: Treino vermelho, Água azul, Alimentação em arco-íris (cada grupo de alimento com sua cor), Foco e Perfil com cores próprias. Contraste mínimo WCAG AA nos dois temas.
- Animações: trocar de aba arrastando a tela para o lado, transições de slide entre telas, animação ao registrar (água enchendo o copo, série concluída). Respeitar "reduzir movimento" do sistema.
- Mascote animado original, que reage ao dia (comemora o treino concluído, bebe água junto), sem nunca cobrar ou culpar.
- Limite: o bundle inicial continua ≤ 300 KB gzip, então o mascote e as animações são leves (SVG/CSS) e carregados sob demanda.

## Fora deste corte

- Fotos ou vídeos dos exercícios.
- Leitura de código de barras e alimentos industrializados por marca (a TACO não tem).
- Sugestão automática de quantidades de comida ou de metas.
- Notificação em hora marcada com o app fechado (impossível numa PWA offline; os avisos de horário vêm do Calendário).

## Requisitos não funcionais

- Continua 100% offline e sem nenhuma requisição de rede.
- O bundle inicial continua ≤ 300 KB gzip, e o catálogo de alimentos é carregado sob demanda.
- Os testes antigos não são editados, e os e2e continuam passando.
