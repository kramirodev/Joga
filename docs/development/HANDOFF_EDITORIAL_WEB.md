---
title: Handoff — redesign editorial do painel web (Wave-01)
status: HANDOFF
domain: development
branch: docs/handoff-editorial-web
verified_against: origin/main@6fa3ae3
verified_at: 2026-12-08
code_paths:
  - web/src/App.tsx
  - web/src/styles.css
  - web/index.html
  - web/src/components/AppHeader.tsx
  - web/src/components/AppShell.tsx
  - web/src/components/AdminRoute.tsx
  - web/src/components/ModerationRoute.tsx
  - web/src/components/ui/PageHeader.tsx
  - web/src/components/ui/Tabs.tsx
  - web/src/components/Feedback.tsx
  - web/src/lib/theme.ts
  - web/src/lib/useTheme.ts
  - web/src/lib/features.ts
  - web/src/pages/LoginPage.tsx
  - web/src/pages/OrganizationsPage.tsx
  - web/src/pages/OrganizationPage.tsx
  - web/src/pages/SettingsPage.tsx
adr_refs: []
supersedes: []
---

# Handoff — redesign editorial do painel web (Wave-01)

Este documento existe para **retomar o redesign do painel web sem redescobrir o que a
`main` já tem nem repetir o trabalho dos branches antigos**. Ele foi escrito depois de
auditar os branches `feat/visual-*` e o estado atual de `origin/main`.

Conclusão curta da auditoria: **a camada visual desses branches já está na `main`**,
em versão posterior e mais completa. Nenhum deles deve ser mergeado. O Wave-01 começa
da `main`, não dos branches.

> Base auditada: `origin/main@6fa3ae3` (merge #142). O `origin/main` avançou para
> `42aa29e` durante a auditoria, mas os dois commits novos são de backend e não alteram
> `web/`. Se o seu checkout estiver em `42aa29e`, o mapa abaixo continua válido.

## 0. Leia primeiro, nesta ordem

1. Este documento.
2. `docs/brand/JOGA_EDITORIAL_DESIGN_SYSTEM.md` — fonte de verdade de cor, tipografia,
   espaçamento, forma, movimento e voz.
3. `web/README.md` — rotas, contratos, comandos e limites do painel. **O parágrafo de
   design em `web/README.md:176-178` está desatualizado** (fala em lime/coral e fonte do
   sistema; o código atual é editorial, claro/escuro, Anton + Plus Jakarta). Ver W3 em
   `docs/_meta/OPEN_QUESTIONS.md`.
4. `web/ADMIN_TASK_QUEUE.md` — pendências de contrato que não podem ser simuladas.
5. `AGENTS.md` e `docs/ai/AGENTS_DETAIL.md` — regras duras de escopo, segurança, testes
   e Git.

Conflito entre este documento e o código: **o código vence para estado atual**; o design
system vence para intenção visual; o conflito vai para `docs/_meta/OPEN_QUESTIONS.md`.

## 1. Objetivo do Wave-01 e princípios

**Objetivo:** levar o painel inteiro ao sistema editorial, com tema claro e escuro,
sem mudar produto, rotas, permissões, contratos ou dados. É redesign de superfície e de
hierarquia, não reescrita funcional.

Princípios, em ordem de prioridade:

1. **Preservar rotas, papéis e guards.** A árvore de rotas é
   `web/src/App.tsx:124-165`. `AdminRoute` (`web/src/components/AdminRoute.tsx:13-25`)
   exige `platform.admin`; `ModerationRoute`
   (`web/src/components/ModerationRoute.tsx:14-26`) exige `moderation.read`. A
   autorização real é do servidor. Nenhum PR visual pode afrouxar, esconder ou
   reordenar autorização.
2. **Tema escuro do painel é primeira classe.** A preferência é `system | light | dark`,
   persistida em `joga.web.theme` (`web/src/lib/theme.ts:1-89`), aplicada antes do
   primeiro render em `web/src/main.tsx:11`, com alternância no header
   (`web/src/components/AppHeader.tsx:345-355`) e escolha em
   `web/src/pages/SettingsPage.tsx:42-78`. Dark usa `#0E0E10`/`#1A1A1F`, nunca preto puro
   em superfície com texto, e `--accent-text: #EF4444` para texto/ícone de marca.
3. **Sem OAuth.** O login é e-mail + senha. Código de seis dígitos existe apenas no
   cadastro e na recuperação de senha (`web/README.md:8`, `web/src/pages/LoginPage.tsx`).
   Não adicionar Google, Apple, passkey ou magic link no painel.
4. **Sem aba “Código”.** As abas de acesso são **Entrar** e **Criar conta**
   (`web/src/pages/LoginPage.tsx:357-378`). Não criar uma terceira aba de login por
   código. O código de e-mail é etapa interna do cadastro/recuperação, não método de
   entrada.
5. **Sem estado simulado.** Toda lista, KPI, linha de tabela, status e valor vem da API.
   Não inventar organização, reserva, repasse, contagem, badge ou “dados de exemplo”.
   Carregando, vazio, erro e sucesso usam `web/src/components/Feedback.tsx`.
6. **Sem animar dinheiro.** Valores monetários, tickets, repasses, comissão e totais
   aparecem estáveis, com `font-variant-numeric: tabular-nums` e alinhamento coerente.
   Nada de count-up, “slot machine”, transição de dígito ou pulso em valor financeiro.
   Movimento só em `transform`, `opacity` e cor, com `prefers-reduced-motion`
   (`web/src/styles.css:4350`).
7. **Escopo é `web/`.** Não alterar `mobile/`, backend, contratos ou migrações nesta
   wave.
8. **Uma única linguagem visual.** Um vermelho de marca (`#C62828`), Anton em display,
   Plus Jakarta em UI, foto P&B com scrim, tom + hairline antes de sombra. Sem glow,
   gradiente colorido, 3D, ícone de biblioteca externa ou hex solto em TSX.

## 2. O que a `main` já tem (não reimplementar)

| Área | Onde está | Estado |
|---|---|---|
| Tokens de cor/tipografia | `web/src/styles.css:57-173` | Claro, escuro por sistema e por `data-theme`; aliases legados preservados |
| Fontes locais e preload | `web/index.html:9-16`, `web/public/fonts/` | Anton, Plus Jakarta variável e Material Symbols, com licenças |
| Shell sidebar + header | `web/src/components/AppShell.tsx:11-34`, `AppHeader.tsx:169-381`, CSS `styles.css:344-566` | Sidebar 256 px, header 64 px, breadcrumb, pill de área |
| Nav responsiva | `styles.css:4635-4746` | Até 980 px vira faixa fixa compacta com rolagem horizontal |
| Tema | `web/src/lib/theme.ts`, `lib/useTheme.ts`, `main.tsx:11` | `system/light/dark`, storage, sync entre abas |
| Login editorial | `web/src/pages/LoginPage.tsx:289-378`, CSS `styles.css:3061-3378` | Split editorial + painel de acesso, imagens claro/escuro |
| Organizações | `web/src/pages/OrganizationsPage.tsx:113-173`, CSS `styles.css:1776-1922` | Lista em cards + formulário lateral |
| Painel da organização | `web/src/pages/OrganizationPage.tsx:287-440` | Abas `overview`, `bookings`, `venues`, `members`, `financial`, `audit` |
| KPIs e tabelas | CSS `styles.css:4801-4860`, `5025-5065` | `kpi-grid`, `kpi-card`, `data-table`, `is-numeric` |
| Admin | `web/src/App.tsx:137-162` | users, sports, venues, venue detail, finance, observability |
| Moderação e configurações | `web/src/pages/ModerationPage.tsx`, `SettingsPage.tsx` | Ferramenta interna separada |

**Consequência para o plano:** tokens, shell/nav, login e organizações já foram
implementados na `main`. Os PRs dessas etapas são **auditoria, correção de lacunas e
prova visual**, não uma segunda implementação. O trabalho restante concentra-se nas
páginas internas (painel da organização, admin, moderação, configurações) e nos estados
de tabela/diálogo em claro e escuro.

## 3. Inventário dos branches antigos

Todos os seis branches partem de `435a683` (merge #133), **não são ancestrais de
`origin/main`** e foram escritos antes do #142. Eles são uma pilha de snapshots:

- `feat/visual-base-web` → base do shell, fontes e estilos;
- `feat/visual-web-login` = base + login;
- `feat/visual-web-orgs` = base + login + organizações;
- `feat/visual-base-tokens` / `feat/visual-mobile-home` / `feat/visual-mobile-welcome`
  são a pilha mobile equivalente.

| Branch | Commits | Entrega principal | Veredito |
|---|---|---|---|
| `feat/visual-base-tokens` | 4 (`fc8c534`…`d0f0d5b`) | Tokens/temas mobile, fontes, artes editoriais, `themes.ts` | SUPERSEDED pela `main` |
| `feat/visual-base-web` | 2 (`1bd89e0`, `9eb9815`) | Fontes web, `index.html`, sidebar, tokens CSS | SUPERSEDED pela `main` (exceto o agregado de licenças) |
| `feat/visual-web-login` | 4 (`+99dcc5c`, `5b43476`) | `LoginPage` editorial e imagens de login | SUPERSEDED; mídia foi trocada por assets em alta |
| `feat/visual-web-orgs` | 5 (`+faaeff1`) | `OrganizationsPage` editorial | SUPERSEDED; arquivo é idêntico à `main` |
| `feat/visual-mobile-home` | 6 (`+996757e`, `42b7a0e`, `4e53668`) | Composição da home mobile | SUPERSEDED; não é escopo web |
| `feat/visual-mobile-welcome` | 5 (`+8a7e75c`) | Composição de criar conta mobile | SUPERSEDED; não é escopo web |

### 3.1 `feat/visual-base-web` — base já absorvida

- `web/index.html:7-16` (theme-color e preload de Plus Jakarta/Anton) é **byte-idêntico**
  ao `web/index.html` atual.
- `web/src/components/AppHeader.tsx:99-230` introduz sidebar, marca, grupos de nav e
  breadcrumb. A `main` evoluiu esse arquivo em `AppHeader.tsx:169-381`: tema,
  configurações, abas da organização, badge de solicitações e central de notificações.
- `web/src/styles.css:57-173` define exatamente os tokens atuais (as mesmas cores,
  fontes, raios e movimento). O bloco `.app-shell`/`.app-sidebar`/`.app-header`
  (`styles.css:346-566`) é a origem do shell atual.
- Fontes e licenças de Anton, Plus Jakarta e Material Symbols já estão em
  `web/public/fonts/` e são referenciadas em `styles.css:10-55`.
- **Único item não absorvido:** `THIRD_PARTY_NOTICES.md` na raiz, que os branches criam.
  A `main` tem licenças por fonte em `web/public/fonts/LICENSE-*`, mas não o agregado.
  Ver W5.

**Descartável:** classes iniciais `brand`, `login-card`, `login-hero`, `org-card` e
`org-list`, substituídas por `login-editorial`/`login-access` e `orgs-*` na `main`.
**Não portar** o `AppHeader` do branch: ele não tem tema, configurações, abas de
organização nem badge de solicitações.

### 3.2 `feat/visual-web-login` — layout absorvido, mídia superada

- `web/src/pages/LoginPage.tsx:292-295` usa `<picture>` com
  `/login/quadra-light.png` e `/login/arena-dark.png` (382×512).
- A `main` (`LoginPage.tsx:292-309`) usa dois `<img>` com
  `/login/quadra-light.jpg` e `/login/arena-dark.jpg` (896×1200). O commit `a83de6a`
  (“assets do login em alta”) foi posterior ao branch.
- O restante da composição (`login-editorial`, `login-access`, marca, título, restrição
  de acesso) é o mesmo que está na `main`.

**Descartável:** os PNGs de 20 KB e o `<picture>` de baixa resolução. **Não regredir**
a resolução das imagens. A escolha entre `<picture>` (carrega uma imagem) e dois `<img>`
(carrega duas, alterna por CSS) está aberta em W2.

### 3.3 `feat/visual-web-orgs` — idêntico à `main`

- `web/src/pages/OrganizationsPage.tsx:113-173` (`orgs-layout`, `orgs-card`,
  `orgs-form__form`) é **o mesmo blob** da `main`.
- O CSS correspondente está em `styles.css:1776-1922`.

**Descartável por completo.** Não há nada a portar.

### 3.4 Branches mobile — referência histórica, não port

A `main` já tem a geração seguinte do design editorial mobile:

- `mobile/src/ui/editorial.tsx:16-46` define `EditorialArtKey` e as artes
  `light`/`dark` em `mobile/assets/editorial/`;
- `mobile/src/ui/theme.ts` tem Anton, `#C62828` e o tema escuro;
- home e criar conta foram refeitos depois (`mobile/src/screens/core.tsx`,
  `mobile/src/screens/entrance.tsx`).

Os branches usam a geração anterior (`mobile/src/ui/themes.ts`,
`welcome-silhouette.png`, `home-basketball-player.png` em `core.tsx:154-155` e
`entrance.tsx:113-115`). **Não são base para nada no web** e não devem ser mergeados
pela lane mobile sem uma auditoria própria.

### 3.5 Por que um merge cego é proibido

`git diff --stat origin/main feat/visual-base-web -- web/` mostra **47 arquivos** e
**−4.985 linhas** em relação à `main`; `feat/visual-web-orgs` mostra **48 arquivos** e
**−4.239 linhas**. O branch é mais velho que funcionalidades atuais: aplicar o diff
removeria `SettingsPage`, `AdminFinancePage`, `AdminObservability*`, `DataFreshness`,
`theme`/`useTheme`, `usePendingBookingRequests` e o header evoluído. O mesmo vale para
os branches mobile.

**Regra:** usar `git show <branch>:<path>` e `git diff origin/main...<branch> -- <path>`
como referência. Nunca `git merge`, `git checkout --theirs` ou cópia em massa.

## 4. Mapa de tokens e componentes

### 4.1 Tokens

Fonte única: `web/src/styles.css`.

| Token | Claro | Escuro | Uso |
|---|---|---|---|
| `--surface` | `#FFFFFF` | `#0E0E10` | Canvas e cards |
| `--surface-soft` | `#F5F5F7` | `#1A1A1F` | Superfície secundária, hover, inputs |
| `--ink` | `#171717` | `#F5F5F7` | Texto principal, fundo de item ativo |
| `--ink-muted` | `#59595E` | `#A1A1AA` | Metadados e rótulos |
| `--divider` | `#ECECEE` | `#27272D` | Hairlines e bordas |
| `--accent` | `#C62828` | `#C62828` | CTA, ponto de marca, badge |
| `--accent-soft` | `#FDECEC` | `#2B1618` | Fundo de destaque |
| `--accent-text` | `#C62828` | `#EF4444` | Texto/ícone de marca |
| `--on-accent` | `#FFFFFF` | `#FFFFFF` | Texto sobre acento |

Contrastes verificados: `#C62828` sobre branco = 5,62:1; `#EF4444` sobre `#0E0E10` =
5,12:1; `#A1A1AA` sobre `#0E0E10` = 7,52:1; `#59595E` sobre branco = 6,96:1.

Regras:

- Se faltar um token, adicione em **todos** os blocos aplicáveis: `:root`,
  `@media (prefers-color-scheme: dark)`, `:root[data-theme="light"]` e
  `:root[data-theme="dark"]`.
- Não remova os aliases legados (`--bg`, `--text`, `--brand`, `--line` etc.) nesta wave:
  as páginas ainda os consomem. Migração de alias é PR próprio, com grep e prova visual.
- Não use hex em TSX. Hoje não há hex em `web/src/**/*.tsx`; preserve isso.
- `--success`/`--warning` hoje apontam para `--ink` e `--danger` para `--accent-text`
  (`styles.css:83-87`). Isso diverge do YAML do design system (ver W4). Não troque para
  verde sem decisão registrada.

Tipografia:

- `--font-display: "Anton"` em `h1` e números de impacto; `h1` é caixa alta,
  `line-height: 0.95` (`styles.css:247-254`).
- `--font-body: "Plus Jakarta Sans"` em `h2`, `h3`, corpo, labels e tabelas.
- Não introduza fonte nova. Material Symbols é a fonte de ícones da navegação; ícones
  de ação continuam em `web/src/components/ui/Icons.tsx` (SVG).

### 4.2 Componentes compartilhados

| Componente | Arquivo | Observação |
|---|---|---|
| `PageHeader`, `SectionHeading`, `Breadcrumbs` | `components/ui/PageHeader.tsx:4-72` | `h1` Anton; eyebrow; ações à direita |
| `Tabs` | `components/ui/Tabs.tsx:12-70` | Roving tabindex, setas/Home/End, `aria-controls` |
| `LoadingBlock`, `SkeletonList`, `ErrorNotice`, `SuccessNotice`, `InfoNotice`, `EmptyState` | `components/Feedback.tsx` | Estados reais, `role=status/alert` |
| `Field`, `TextField`, `TextareaField`, `SelectField`, `CheckboxField` | `components/ui/Field.tsx` | Label acima, erro associado, foco no primeiro inválido |
| `MoneyField` | `components/ui/MoneyField.tsx` | Entrada monetária normalizada em string; nunca float |
| `PhoneField` | `components/ui/PhoneField.tsx` | E.164, seletor de país |
| `Modal`, `Drawer` | `components/ui/Modal.tsx`, `Drawer.tsx` | Foco preso, Esc, retorno de foco |
| `Toast` | `components/ui/Toast.tsx` | Feedback não bloqueante |
| `Pagination` | `components/ui/Pagination.tsx` | `limit/offset` |
| `NotificationCenter` | `components/NotificationCenter.tsx` | Sino e central interna |
| `DataFreshness` | `components/ui/DataFreshness.tsx` | “Atualizado às HH:MM” |

Classes CSS que formam o vocabulário: `.card` (`styles.css:704`), `.button` e variantes
(`796-942`), `.tabs` (`1282`), `.segmented` (`1353`), `.kpi-grid`/`.kpi-card` (`4801`),
`.data-table` (`5025`), `.stat-card`, `.notice`, `.theme-option` (`5248`).

### 4.3 Onde cada página consome isso

| Página | Arquivo | Pontos de atenção |
|---|---|---|
| Login | `pages/LoginPage.tsx:289-378` | Split editorial, imagens por tema, abas Entrar/Criar conta, foco e erros |
| Organizações | `pages/OrganizationsPage.tsx:113-173` | Cards de organização + formulário CNPJ/CPF; não mudar validação |
| Painel da organização | `pages/OrganizationPage.tsx:287-440` | `Breadcrumbs`, `PageHeader`, `Tabs`, painéis por aba |
| Visão geral | `pages/organization/OverviewPanel.tsx` | KPIs, “repasses a liberar”, atenção operacional |
| Reservas | `pages/organization/BookingsPanel.tsx` | Tabela vira cartão abaixo de 1023 px (`styles.css:5116-5196`); `data-label` obrigatório |
| Financeiro | `pages/organization/FinancialPanel.tsx`, `BookingFinancialDialog.tsx` | Valores, repasse, contestação, comprovante; sem animação |
| Quadras/espaços | `pages/organization/VenuesPanel.tsx`, `pages/venue/SpacesPanel.tsx`, `PhotosPanel.tsx` | Agenda, preço, disponibilidade, fotos |
| Membros/auditoria | `pages/organization/MembersPanel.tsx`, `AuditPanel.tsx` | Papéis e trilha append-only |
| Admin usuários | `pages/admin/AdminUsersPage.tsx` | Drawer, ações com motivo, CPF mascarado |
| Admin esportes | `pages/admin/AdminSportsPage.tsx` | Catálogo, formatos, faixas de preço |
| Admin quadras | `pages/admin/AdminVenuesPage.tsx`, `AdminVenueDetailPage.tsx`, `AdminVenueCreateDialog.tsx` | Formulário em etapas, CEP, coordenadas |
| Admin financeiro | `pages/admin/AdminFinancePage.tsx` | Leitura sob `platform.admin`; não é receita da organização |
| Observabilidade | `pages/admin/AdminObservability*.tsx` | Eventos, filtros, exportação; linguagem interna |
| Moderação | `pages/ModerationPage.tsx` | Fila, decisão, recurso; não usar linguagem de jogador |
| Configurações | `pages/SettingsPage.tsx:42-78` | Preferência de tema; manter `system` como padrão |

## 5. Ordem de execução em PRs pequenos

Cada PR deve caber em uma revisão e tocar apenas os arquivos do seu escopo. Se um PR
precisar de “ajustes em várias páginas”, divida por página.

| PR | Escopo | Arquivos esperados | Gate principal |
|---|---|---|---|
| **PR-01** | Este handoff + apontamentos W1–W5 | `docs/development/HANDOFF_EDITORIAL_WEB.md`, `docs/_meta/OPEN_QUESTIONS.md` | Revisão de doc; zero diff em `web/` |
| **PR-02** | Auditoria de tokens/tipografia | `web/src/styles.css` (somente se faltar token) | Nenhuma mudança visual não intencional; screenshots de login/organizações |
| **PR-03** | Shell/nav (sidebar, header, faixa ≤980 px) | `AppHeader.tsx`, `AppShell.tsx`, `styles.css:344-566`, `4635-4746` | Teclado, ativo, sem overflow 390/768/1440; guards intactos |
| **PR-04** | Login | `LoginPage.tsx`, `styles.css:3061-3378`, assets em `public/login/` se W2 decidir | Sem OAuth, sem aba Código, contraste, duas imagens/tema |
| **PR-05** | Organizações | `OrganizationsPage.tsx`, `styles.css:1776-1922` | Fluxo CNPJ/CPF intacto; empty/erro/loading |
| **PR-06** | Painel: visão geral + reservas | `OverviewPanel.tsx`, `BookingsPanel.tsx` | KPIs reais, tabela→cartão, `tabular-nums` |
| **PR-07** | Painel: financeiro | `FinancialPanel.tsx`, `BookingFinancialDialog.tsx` | Sem animação de dinheiro; rótulos de repasse/comissão |
| **PR-08** | Painel: quadras, membros, auditoria + `VenuePage` | `VenuesPanel.tsx`, `MembersPanel.tsx`, `AuditPanel.tsx`, `pages/venue/*` | Agenda/preço legíveis; papéis e auditoria intactos |
| **PR-09** | Admin: usuários + esportes | `AdminUsersPage.tsx`, `AdminSportsPage.tsx`, `AdminShared.tsx` | Ações com motivo, drawer, foco, catálogo |
| **PR-10** | Admin: quadras + detalhe + criação | `AdminVenuesPage.tsx`, `AdminVenueDetailPage.tsx`, `AdminVenueCreateDialog.tsx` | Etapas, CEP, validação, sem simulação |
| **PR-11** | Admin: financeiro + observabilidade | `AdminFinancePage.tsx`, `AdminObservability*.tsx` | Leitura, filtros, exportação, CSP |
| **PR-12** | Moderação + configurações | `ModerationPage.tsx`, `SettingsPage.tsx` | Ferramenta interna, tema `system/light/dark` |

Dependências: PR-02 antes de qualquer página; PR-03 antes de PR-04/05; PR-06–08 podem
seguir em paralelo depois do shell; PR-09–11 são independentes entre si.

**Para cada PR**, anexar ao menos:

- screenshot **1440×1024** do(s) route(s) tocado(s), em **claro e escuro**;
- screenshot **390×844** quando o PR mexer em shell, tabela ou modal;
- `git diff --stat` mostrando que só os arquivos esperados mudaram.

Rotas para captura: `/login`, `/`, `/organizations/:organizationId` (abas
`overview`, `bookings`, `financial`, `venues`, `members`, `audit`), `/settings`,
`/moderation`, `/admin/users`, `/admin/sports`, `/admin/venues`,
`/admin/venues/:venueId`, `/admin/finance`, `/admin/observability`. Use uma conta real;
não crie rota nem dado para a screenshot.

## 6. Riscos e o que não fazer

| Risco | Gravidade | Mitigação |
|---|---|---|
| Merge cego de `feat/visual-*` | Crítica | Proibido. Só `git show`/`git diff` como referência. O diff removeria milhares de linhas atuais |
| Regressão de guard/capability | Crítica | Não alterar `App.tsx:124-165`, `AdminRoute`, `ModerationRoute` nem a derivação de nav em `AppHeader.tsx:88-94` sem PR próprio e teste negativo |
| Regressão de CSP | Alta | Sem `style` inline, sem script inline, sem CDN/fonte externa, sem `unsafe-inline`. Validar com `pnpm build` (`web/scripts/check-csp.mjs`) |
| Contraste e acessibilidade | Alta | Texto ≥ 4,5:1; foco visível; alvo ≥ 44 px; tabs com teclado; `aria-current`; testar claro/escuro |
| Semântica financeira | Crítica | Valor do espaço não é receita JOGA; `charged_cents` não é receita; repasse/comissão/contestação com os rótulos de `web/README.md:141-155` |
| Animação de valor | Alta | Nenhum count-up/transição de dígito; `tabular-nums`; `prefers-reduced-motion` |
| Flash de tema | Média | Manter `initTheme()` antes do render; não mover tema para `useEffect` de página |
| Testes acoplados ao markup | Média | `AppHeader.test.tsx`, `LoginPage.test.tsx`, `OrganizationPage.test.tsx` usam roles/labels; rodar e ajustar só o necessário |
| Especificidade CSS/aliases | Média | Não remover aliases; não usar `!important`; prefira bloco novo no fim com comentário de seção |
| Nav móvel em 980 px | Média | Validar 390/768/1024; a faixa fixa não pode cobrir âncoras (`scroll-margin-top`) |
| Material Symbols pesado | Baixa | Não pré-carregar o ícone; manter preload só de body/display |
| Escopo crescer para “produto novo” | Alta | PR por página; sem nova rota, novo dado, nova lib ou nova tela |

**Não fazer:**

- não mergear nem copiar os branches `feat/visual-*`;
- não alterar `mobile/`, backend, contratos, migrações ou `AGENTS.md`;
- não adicionar OAuth, passkey, magic link ou aba “Código”;
- não inventar organização, reserva, KPI, repasse, badge ou estado “demo”;
- não animar dinheiro nem usar count-up;
- não adicionar fonte, CDN, `@import`, CSS-in-JS ou biblioteca de UI;
- não trocar `--success` para verde sem decisão (W4);
- não remover os aliases de token nesta wave;
- não mudar texto de contrato/erro canônico sem conferir backend e testes;
- não “consertar” a lógica de negócio junto com o visual.

## 7. Checklist de aceite por PR

- [ ] O PR toca apenas os arquivos listados no escopo.
- [ ] `web/src/App.tsx` não mudou (salvo PR que declare rota, o que o Wave-01 não faz).
- [ ] `AdminRoute`/`ModerationRoute` e a derivação de capabilities seguem intactos.
- [ ] Nenhuma chamada a `/admin/*` ou `/moderation/*` acontece sem a capability.
- [ ] Nenhum dado mockado, hardcoded ou “de exemplo” entrou.
- [ ] Estados de carregando, vazio, erro e sucesso foram vistos nas duas temas.
- [ ] Valores usam `tabular-nums`; nenhum valor anima.
- [ ] Tema claro e escuro conferidos; preferência `system` continua o padrão.
- [ ] 1440×1024 claro/escuro anexado; 390×844 quando aplicável.
- [ ] Sem overflow horizontal em 390, 768 e 1440.
- [ ] Teclado: tab, shift+tab, setas nas tabs, Esc em modal/drawer, foco devolvido.
- [ ] Contraste de texto e foco ≥ 4,5:1; alvo de toque ≥ 44 px.
- [ ] `pnpm lint`, `pnpm typecheck`, `pnpm test` e `pnpm build` verdes.
- [ ] `git diff --stat` sem arquivos inesperados; sem alteração em `mobile/`.
- [ ] Nenhuma imagem/fonte externa; CSP continua estrita.

## 8. Como validar localmente

```powershell
cd C:\Users\crn26\.local\share\opencode\worktree\133308\web-handoff\web
pnpm install --frozen-lockfile
pnpm lint
pnpm typecheck
pnpm test
pnpm build
pnpm dev
```

- `pnpm build` também roda `node scripts/check-csp.mjs`; falha se a CSP perder uma
  diretiva ou ganhar `unsafe-inline`.
- O dev server abre em `http://localhost:5173` e faz proxy de `/api` para
  `http://127.0.0.1:8000` (`web/README.md:48-72`).
- Para screenshots, use o navegador em 1440×1024 e 390×844, com
  `prefers-color-scheme` claro e escuro. O painel não tem ferramenta de screenshot
  versionada; anexe as imagens ao PR.
- Não rode emulador nem toque no app mobile.

## 9. Próximo passo

1. Revisar e mergear o PR-01 (este handoff + W1–W5).
2. Capturar a linha de base da `main` nas rotas da seção 5, claro e escuro, para medir
   o antes.
3. Executar PR-02 (tokens/tipografia) sem mudança funcional.
4. Seguir PR-03 → PR-04/05 → PR-06–08 → PR-09–12.
5. Só depois de W2/W4 decididos, tocar mídia do login e cores semânticas. Até lá, manter
   o comportamento atual.

## 10. Arquivos desta rodada

- `docs/development/HANDOFF_EDITORIAL_WEB.md` (novo).
- `docs/_meta/OPEN_QUESTIONS.md` (entradas W1–W5).

Nada em `web/` foi alterado. Nada foi commitado ou enviado.
