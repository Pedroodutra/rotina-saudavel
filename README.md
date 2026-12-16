# Rotina Saudável

App web instalável (PWA) para organizar **água, remédios e treino**. Funciona 100% offline:
depois de aberto uma vez, roda em modo avião, e os dados ficam só no aparelho (IndexedDB).
Não tem servidor, conta nem rastreamento. É destinado a pessoas com 18 anos ou mais e não
dá orientação médica.

## Como rodar

Requer Node 22.

```bash
npm i               # instala as dependências
npm run dev         # servidor de desenvolvimento (http://localhost:5173)
npm test            # testes unitários e de tela (vitest)
```

Outros comandos:

| Comando | O que faz |
| --- | --- |
| `npm run lint` / `npm run typecheck` | ESLint e TypeScript |
| `npm run build` | build de produção em `dist/` (com service worker) |
| `npm run preview` | serve o build localmente |
| `npm run check:bundle` | falha se o JS inicial passar de 300 KB gzip (rode depois do build) |
| `npm run e2e` | Playwright: jornada offline sobre o build (rode `npm run build` antes) |
| `npm run icons` | regenera os ícones PNG de `public/icons/` |

Para o e2e, instale o navegador uma vez com `npx playwright install chromium`. Se o download
não for possível, aponte para um Chromium já instalado com
`PLAYWRIGHT_CHROMIUM_PATH=/caminho/do/chrome npm run e2e`.

## Arquitetura

- `src/domain/` — regras puras em TypeScript (água, recorrência, remédios, treino, `.ics`, alarme, backup); sem DOM nem banco.
- `src/data/` — persistência com Dexie (IndexedDB), cifra de campos e serviços de backup/exclusão.
- `src/ui/` — telas em Preact com abas por estado local (sem roteador); dados injetados por props.
- `src/pwa/` — registro do service worker (Workbox via `vite-plugin-pwa`), atualização só quando a pessoa toca em "Atualizar".
- Fronteiras checadas pelo ESLint: o domínio não importa dados/UI; dados não importam UI.

### CI local (custo zero)

A CI roda no seu computador, sem GitHub Actions:

- `npm run ci` — lint, typecheck, testes, build, orçamento de bundle e e2e offline.
- `npm run ci -- --fast` — só lint, typecheck e testes.
- Um gancho `pre-push` (em `.githooks/`, ativado sozinho pelo `npm install`) roda a versão rápida
  antes de cada `git push`. Para pular uma vez: `git push --no-verify`.
- O e2e precisa do Chromium do Playwright uma vez: `npx playwright install chromium`.

O workflow `.github/workflows/ci.yml` continua no repositório, mas só roda se você mandar
(Actions → CI → Run workflow), então não consome minutos.

## Deploy grátis (repositório privado)

O app é estático: basta publicar a pasta `dist`. Nenhum segredo é necessário.

### Cloudflare Pages (recomendado)

1. Entre em <https://dash.cloudflare.com> → **Workers & Pages** → **Create** → aba **Pages** →
   **Connect to Git**.
2. Autorize o GitHub e escolha **somente** este repositório (privado funciona no plano grátis).
3. Em *Set up builds and deployments*:
   - **Framework preset:** None
   - **Build command:** `npm run build`
   - **Build output directory:** `dist`
4. Em **Environment variables**, adicione `NODE_VERSION` = `22`.
5. **Save and Deploy**. Cada push na branch principal publica de novo; pull requests ganham
   uma URL de prévia. O endereço final é `https://<projeto>.pages.dev` (HTTPS, exigido para o PWA).

### Alternativa: Netlify

1. <https://app.netlify.com> → **Add new site** → **Import an existing project** → GitHub →
   escolha o repositório.
2. **Build command:** `npm run build` · **Publish directory:** `dist`.
3. Em **Site configuration → Environment variables**, adicione `NODE_VERSION` = `22`.
4. **Deploy**. O endereço fica `https://<site>.netlify.app`.

> A nova versão publicada aparece no app como "Nova versão disponível" e só é aplicada
> quando a pessoa toca em **Atualizar**.

## Instalar no celular

- **Android (Chrome):** abra o endereço → menu ⋮ → **Instalar app** (ou "Adicionar à tela
  inicial"). Abra uma vez com internet; depois funciona offline.
- **iPhone (Safari):** abra o endereço no Safari → botão **Compartilhar** → **Adicionar à Tela
  de Início** → **Adicionar**. Abra pelo ícone uma vez com internet.

## Lembretes com o app fechado

Um PWA não consegue tocar alarme com o app fechado. Por isso o app entrega os horários para
os apps do próprio celular:

### Calendário (.ics)

Em **Ajustes → Lembretes no Calendário → Exportar para o Calendário**, o app gera um arquivo
`.ics` com os horários de água e remédios. Abra-o no Calendário do celular (Google Agenda,
Calendário do iPhone) e importe. Cada lembrete tem um identificador fixo (UID), então
reimportar depois de mudar horários **substitui** os eventos em vez de duplicar. Quando os
horários mudam, o app avisa para exportar de novo.

### Alarme do relógio

Em **Ajustes → Alarme dos remédios**, cada horário tem um botão **Criar alarme às HH:MM**.

- **Android:** o botão abre o app Relógio com o alarme preenchido (intent `SET_ALARM`); é só
  confirmar.
- **iPhone:** o botão roda o Atalho **Rotina Criar Alarme**, que precisa ser criado uma vez:
  1. Abra o app **Atalhos** → **+** (novo atalho).
  2. Toque no nome no topo e renomeie para exatamente `Rotina Criar Alarme`.
  3. Toque no ícone de informações (ⓘ) ou em **Configurações do atalho** e ative
     **Receber entrada** do tipo **Texto** (aceita "Entrada do Atalho").
  4. Adicione a ação **Criar alarme** (categoria Relógio).
  5. No campo **Hora** da ação, toque e escolha a variável **Entrada do Atalho**
     (o app envia o texto `HH:MM`, por exemplo `08:30`).
  6. Opcional: em **Rótulo**, escreva "Remédio". Desative "Mostrar ao executar" se quiser
     que crie sem perguntar.
  7. Toque em **OK**. Na primeira vez que o app chamar o Atalho, o iPhone pede permissão:
     toque em **Permitir**.

## Backup no Google Drive

Em **Ajustes → Backup → Exportar**, defina uma senha e gere o arquivo. Ele sai cifrado
(AES-GCM, chave derivada da senha). Na folha **Compartilhar** do celular, escolha **Drive**
(ou "Salvar em Arquivos" no iPhone) para guardar. Para restaurar, use **Importar** no mesmo
lugar e escolha o arquivo no Drive/Arquivos. Sem a senha, o backup não pode ser aberto.

## Roteiro de verificação manual (aparelho real)

Itens que só um celular de verdade confirma. Faça em Android e iPhone:

1. **Instalação e modo avião:** instale (seção acima), abra uma vez, ative o modo avião,
   feche o app de vez e abra pelo ícone. Navegue pelas 5 abas e registre água: tudo deve
   funcionar.
2. **Atualização:** publique uma versão nova, abra o app com internet: deve aparecer
   "Nova versão disponível"; nada muda até tocar em **Atualizar**.
3. **.ics substitui eventos:** exporte e importe o `.ics`; mude um horário de remédio, exporte
   e importe de novo. O Calendário deve ter o horário novo **sem** duplicar o antigo (UID fixo).
   Anote o comportamento de cada app de calendário testado.
4. **Android `SET_ALARM`:** toque em **Criar alarme às HH:MM**; o Relógio deve abrir com hora,
   minuto e rótulo preenchidos.
5. **Atalho do iPhone:** com o Atalho criado, toque em **Criar alarme às HH:MM**; o alarme
   deve aparecer no app Relógio no horário certo.
6. **Compartilhar → Drive:** exporte um backup, salve no Drive, apague os dados do app,
   importe o arquivo com a senha e confira os registros.

## Ícones

Gerados por `scripts/generate-icons.mjs` (desenho próprio).
