---
title: Questões abertas e decisões assumidas
status: PARTIAL
domain: meta
verified_against: 23a5dcc
verified_at: 2026-12-05
code_paths: []
adr_refs: []
supersedes: []
---

# Questões abertas e decisões assumidas

Este arquivo registra (a) as decisões do Gate 0 adotadas por default e (b) divergências
entre fontes que não podem ser resolvidas arbitrariamente. Regra: quando o dono não
responde, adota-se o default e marca-se **ASSUMED**. Nenhuma decisão aqui altera código.

## D1–D7 — decisões do Gate 0

| # | Decisão | Default adotado | Estado | Observação |
|---|---|---|---|---|
| D1 | Árvore suja na `main` | `git switch -c docs/ai-first-knowledge` preservando alterações; proibido stash/reset/checkout -- | **ASSUMED e executado** | 22 entradas preservadas; nenhum conteúdo perdido |
| D2 | `graphify-out/` versionado? | Ignorado no Git; artefato regenerável | **ASSUMED** | Ainda não existe `graphify-out/` |
| D3 | ADR 0070 duplicado (`0070-assinatura-*` e `0070-pedido-de-entrada-em-cla`) | Renumerar a de assinatura para 0094; 0070 fica com o pedido de entrada em clã | **RESOLVIDA em 2026-12-10** | A primeira tentativa renumerou o clã para 0075, que já é Supabase; corrigido no PR `docs/` |
| D4 | Escopo do mapa | `backend/app`, `backend/workers`, `backend/scripts`, `backend/migrations`, `mobile/src`, `web/src` | **ASSUMED e estendido** | Extensão pedida na revisão da medição: 3 das 5 lacunas do GT estavam em scripts/migrations |
| D5 | Idioma | pt-BR no conteúdo; identificadores em inglês | **ASSUMED** | — |
| D6 | Canônicos antigos (`JOGA_DOCUMENTACAO_TECNICA.md`, `..._CONCEITO_PRODUTO.md`) | Arquivar com ponteiro para os novos | **ASSUMED** | Feito no Gate 5 via `git mv` |
| D7 | Graphify envia código para API externa? | Se sim, não instalar sem autorização explícita | **VERIFICADO: AST local** | Ver nota abaixo |

### Nota D7 — verificação de rede do Graphify

- O `token-skill` (WebitroHQ) documenta: “The map is built locally by graphify from the
  AST (tree-sitter, 30 languages). **No LLM calls, no API key, nothing leaves your
  machine.**”
- O Graphify, no modo multimodal (PDF/imagem/doc), usa Claude/visão. **Esse modo não será
  usado.** O build fica restrito aos caminhos de código do D4; `docs/`, PDFs e imagens
  ficam fora.
- Consequência: a instalação é local, sem enviar código nem documentos a API externa.
  A missão (Gate 1) autoriza a instalação local; a rede só é usada para baixar o pacote
  do PyPI/GitHub.
- Se qualquer comando do Graphify tentar chamada de LLM, ele é **bloqueado** e registrado
  como limitação.

## Divergências entre fontes (Gate 3/4)

Nenhuma foi resolvida por escolha arbitrária: as duas versões ficam preservadas nos
arquivos de origem (arquivados) e o conflito fica registrado aqui.

| # | Fontes | Divergência | Estado | Decisão |
|---|---|---|---|---|
| C1 | `PLANS.md:38` × `docs/decisions/2026-11-28-catalogo-mensal-e-passe.md` | `PLANS.md` fala em assinatura mensal/trimestral/semestral; a decisão de 28/11 encerra trimestral/semestral e fixa 20/40/70. | RESOLVIDA por 0079 | A decisão de 28/11 virou a **ADR 0079** (catálogo 20/40/70); a assinatura 20/40/60 ficou como ADR 0094, substituída em parte. |
| C2 | `docs/ADR/0094-assinatura-*` × `docs/decisions/2026-11-28-catalogo-mensal-e-passe.md` | Tamanhos 20/40/60 × 20/40/70; semestral 40 × passe separado. | RESOLVIDA por 0079 | Catálogo vigente é o da **ADR 0079** (20/40/70, passe separado); a mecânica de franquia da 0094 permanece. |
| C3 | `docs/ADR/0094-assinatura-*` §8.1 + CDC art. 49 × `docs/decisions/2026-11-28-catalogo-mensal-e-passe.md` | Reembolso integral em 7 dias × reembolso proporcional ao não usado. | RESOLVIDA por decisão do dono | A regra proporcional foi registrada na **ADR 0079 §6** com o risco jurídico aceito; o parecer segue pendente. |
| C4 | ADR 0043 §2 × ADR 0094 × decisão de 28/11 | Passe: 10/20/30/50 a R$ 3,25 × passe de temporada R$ 42,50. | RESOLVIDA por 0079 | Três camadas reconciliadas na **ADR 0079** (passe separado a R$ 42,50). |
| C5 | `docs/DATA_MODEL.md:228` × ADR 0046 | Troféus em casuais × somente ranqueadas. | RESOLVIDA por 0046 | Manter a leitura da 0046; o texto técnico antigo fica no arquivo histórico. |
| C6 | ADR 0052 × ADR 0055 | Quadra pública com receita própria × gratuita. | RESOLVIDA por 0055 | 0052 é histórico; não orienta implementação. |
| C7 | ADR 0038 × ADR 0039 | Desistência sem reembolso × política consolidada. | RESOLVIDA por 0039 | 0038 é histórico. |
| C8 | `founder/facts.md` 28/11 × 29/11 | Cartão só 1x × passe em até 3x. | ABERTA | O próprio `facts.md` registra a substituição; preservar as duas datas. |
| C9 | `_meta/OPEN_QUESTIONS.md` D3 × `founder/facts.md` | D3 reserva 0075 para o ADR de clã; `facts.md` reserva 0075 para o catálogo. | RESOLVIDA em 2026-12-10 | **0075 é Supabase.** Clã fica em **0070**, assinatura em **0094** e catálogo na **0079**; nenhuma lacuna foi ocupada à força. |
| C10 | ADR 0049 × ADR 0068 × `PENDENCIAS.md` | NFS-e bloqueada × cadeia proposta × placeholder `pending_manual`. | ABERTA | 0068 é proposta; produção continua bloqueada. Não é contradição de estado. |
| C11 | `prototypes/redesign/docs/14_SISTEMA_VISUAL_ATUAL.md` §8 × `docs/brand/JOGA_EDITORIAL_DESIGN_SYSTEM.md` (06/12/2026) | Doc 14 proíbe verde de sucesso; o design system novo define `success #166534`, `warning #92400E`, `error #B91C1C`. | **DECIDIDA pelo dono em 06/12/2026** | Para as 47 telas do protótipo, vence o protótipo (sem verde de sucesso). Para telas **sem protótipo**, vence `docs/brand/JOGA_EDITORIAL_DESIGN_SYSTEM.md`, inclusive as cores semânticas. Registrar a distinção no ticket da tela. |
| C12 | `docs/product/ELOS_E_INSIGNIAS.md` (07/12/2026) × `backend/app/modules/ratings/engine.py` (`DIVISIONS`) e `mobile/src/ui/datetime.ts` (`divisionLabel`) | Nomenclatura das divisões: o doc aprovado fixa Iniciado, Competidor, Campeão, Coroado, Lenda e o estado "Em colocação"; o código expõe `BRONZE/SILVER/GOLD/PLATINUM/DIAMOND/PROVISIONAL` e o app rotula Bronze, Prata, Ouro, Platina, Diamante, Provisório. | ABERTA | Atual: código. Futuro: nomes do doc. A troca exige release coordenada — valores de `division`/`next_division`, `divisionLabel()`, docs e arte. Não implementar sem essa release. |
| C13 | `backend/app/modules/season/service.py:42-47` (branch `feat/backend-finance-events-v1`, `0fe12d4`) × `docs/ESPECIFICACAO_DADOS_FINANCEIROS.md:55`/`:134` | Teto diário de XP: o código aplica `DAILY_XP_CAP = 1_000` fixo, com dia em `America/Sao_Paulo`; a spec prevê `season_rules.daily_xp_cap`, tabela/campo ainda `PLANNED`. | ABERTA | Atual: 1.000 fixo. Futuro: `season_rules.daily_xp_cap`. O valor é provisório; o dono decide o número e a regra por temporada. Não criar o campo sem essa decisão. |
| C14 | `docs/ADR/0082-chaves-de-lobby-e-criacao-gratuita-de-lobby-fechado.md` §2.4/§10 (07–08/12/2026) × `backend/app/modules/lobby_keys/models.py`, `backend/app/modules/lobby_keys/service.py` e `backend/app/modules/closed_lobbies/service.py` (`main`, `3c97a1e`) | Documentação atrasada: a ADR 0082 ainda diz "nada desta ADR está implementado" e mantém o gate `private_lobby` da ADR 0081, mas o código já tem `lobby_keys`, eventos e reserva/consumo/devolução na criação `AUTO`/`APPROVAL`. | ABERTA | Atual: código. Futuro: atualizar a ADR 0082 (status e §10) e o `PENDENCIAS.md`, sem mudar comportamento de produto. Ver a nota C14 para os três achados operacionais. |

### Nota C13 — teto diário de XP

- **Atual (código, ainda não no `main`):** `DAILY_XP_CAP = 1_000` em
  `backend/app/modules/season/service.py:45`; o dia é `America/Sao_Paulo`
  (`:47`, `xp_day` em `:217`) e o teto é aplicado em `award_xp` (`:334`). A
  primeira tentativa acima do teto emite `xp.capped` (`:265`) com `day`,
  `xp_gross`, `xp_credited`, `cap` e `source`, deduplicado por
  temporada/jogador/dia (`:278`); `admin` fica fora do teto (`:46`). A
  implementação está na branch `feat/backend-finance-events-v1` (`0fe12d4`); o
  `main` em `cb534e0` ainda não a contém.
- **Futuro (spec):** `season_rules.daily_xp_cap` em
  `docs/ESPECIFICACAO_DADOS_FINANCEIROS.md:55` e `:134`; a tabela
  `season_rules` não existe. O agregado `xp_daily` (`xp_earned`/`cap_hit`)
  continua pendente (`:58` e `:147`).
- **Risco:** 1.000 é número provisório, sem decisão de produto. Mudar o valor
  muda o XP creditado, o payload de `xp.capped` e a reconciliação. O dono decide
  o número e a regra por temporada na decisão de produto + migração de
  `season_rules` (e `xp_daily`).
- **Estado, não conflito:** na branch `feat/backend-finance-events-v1`,
  `metadata schema_version=1` já está implementado em
  `backend/app/modules/finance/events.py:79`/`:81`, com as chaves obrigatórias
  de `xp.capped` em `:87`; eventos legados sem a chave continuam legíveis.

### Nota C14 — ADR 0082 atrasada × chaves de lobby no código

- **Atual (código, `main`):** a tabela `lobby_keys`, os eventos append-only e o
  ciclo `AVAILABLE → HELD → CONSUMED`/`released` existem em
  `backend/app/modules/lobby_keys/`; o lobby fechado reserva a chave na criação
  em `AUTO`/`APPROVAL` e a devolve no cancelamento antes do consumo. O gate
  `private_lobby` da ADR 0081 não é mais o que decide a criação.
- **Futuro (doc):** a ADR 0082 §10 ainda afirma que "nada desta ADR está
  implementado" e que o gate `private_lobby` continua valendo. É documentação
  atrasada, não uma regra vigente. Atualizar a ADR e o `PENDENCIAS.md` sem
  mudar o comportamento atual.
- **Achado (a) — lobby fechado não cria `matches`:** a confirmação grava
  `lobby.status = "CONFIRMED"` e, na quadra privada, uma `Booking`
  (`closed_lobbies/service.py:1589`/`:2353`), mas nenhum `Match`. Só o worker
  de matchmaking cria `matches`; logo, fluxos pós-partida (resultado, elo,
  insígnia por partida) não correm para lobby fechado.
- **Achado (b) — lobby público `CONFIRMED` pode ser cancelado e a chave
  consumida não volta:** `cancel` só bloqueia `CONFIRMED` quando há
  `booking_id` (`closed_lobbies/service.py:750-751`); em quadra pública
  `booking_id` é `None`, o cancelamento responde 200 e `release_for_lobby` só
  devolve chave `HELD`. A ADR 0082 §2.4 e a questão aberta 5 (§9) deixam o
  destino pós-consumo como **PROPOSED**, mas o código já responde: a chave
  consumida não retorna.
- **Achado (c) — elos sem subdivisões:** `DIVISIONS` em
  `backend/app/modules/ratings/engine.py:27` expõe só
  `BRONZE..DIAMOND` (com `PROVISIONAL` para quem ainda não se colocou), sem
  subdivisões por faixa. Coerente com C12 para o vocabulário do código.
- **Como foi observado:** `backend/scripts/verify_owner_flows.py` exercita esses
  caminhos em banco `*_verify` e imprime a matriz PASS/FAIL (ver
  `backend/scripts/README.md`).

### Observação sobre ADR 0075/0076 (resolvida em 2026-12-10)

A missão pediu renumerar o ADR de clã para 0075 (D3). O `founder/facts.md` (fonte futura)
reserva 0075 para o catálogo. Para não escolher silenciosamente, adotava-se:

- ~~**0075** = pedido de entrada em clã~~ — **inválido: 0075 é `endurecimento-supabase`.**
- ~~**0076** = catálogo mensal/passe~~ — **formalizado na ADR 0079; 0076 segue lacuna.**

Estado reconciliado: **0070** = pedido de entrada em clã; **0079** = catálogo 20/40/70;
**0094** = assinatura com franquia (ex-0070); 0076/0077 continuam lacunas.

## Achados do Gate 6 (revisor independente)

| ID | Achado | Estado | Ação |
|---|---|---|---|
| G1 | Medição v3 (48 execuções, n=3): Q1–Q5 e K3 melhoram em linhas (1,21×–2,39×); K2 regride (0,38×); K1 1,20×; 1 path inventado em 48; algumas execuções estouraram 15 calls | **UNKNOWN** | Publicado em `_meta/MEASUREMENT.md`. Não é veredito forte: variância alta, protocolo violado em parte das execuções. Recomendação: não investir mais em volume; corrigir K2 e o teto de calls. |
| G2 | `DATA_MODEL.md` dizia head `y8b9c0d1e2f3`/67 revisões; código tem `d9e0f1a2b3c4`/80 | RESOLVIDO | Cabeçalho atualizado. |
| G3 | `BUSINESS_RULES` tratava quadra pública gratuita como implementada | RESOLVIDO | Marcado PLANNED_CONFIRMED; código rejeita preço <= 0. |
| G4 | Revogação de item de passe não comprovada no código | RESOLVIDO | Texto ajustado para “regra definida, não comprovada”. |
| G5 | `reservas.md` citava estado `AWAITING_VENUE` inexistente | RESOLVIDO | Trocado por `HOLD_CONFIRMED` e estados reais. |
| G6 | `THREAT_MODEL` desatualizado (ledger/Redis) | RESOLVIDO | Nota de atualização no topo; documento permanece histórico. |
| G7 | `FEATURES_INDEX` sem catalog/chat/email/geo/pricing/app_config | RESOLVIDO | Linhas adicionadas com paths reais. |
| G8 | `ROADMAP` sem piloto da Fase 10 | RESOLVIDO | Linha adicionada. |
| G9 | `index.json` sem `MEASUREMENT.md` | RESOLVIDO | Regerado (144 docs). |
| G10 | `decisions/INDEX` omitia 0022/0051/0056 | RESOLVIDO | Adicionados. |
| G11 | `code_paths` dos ADRs era genérico | RESOLVIDO | Mapeado por módulo real. |
| G12 | Redundância entre BUSINESS_RULES e docs de feature | ACEITO | É intencional (regra transversal × fluxo); a divergência de passe foi corrigida. |
| G13 | S1 só dispara acima de 400 linhas; K2/K3 usam docs de 85–91 linhas e são lidos inteiros | **RESOLVIDO/PARCIAL** | Gatilho baixado para 120 linhas (T5). Q1–Q4 usam intervalos; K2 ainda regride por abrir a decisão de 470 linhas. |
| G14 | README de roteamento (89 linhas) é maior que o README antigo (26) | **ACEITO** | Melhora a navegação, mas aumentou o pedágio de conhecimento (≈726→≈996 tokens). |
| G15 | K2 regrediu (0,38×): a view de temporada não impediu o agente de abrir `docs/decisions/2026-11-28-catalogo...` (470 linhas) | **ABERTO** | Próximo experimento: resumir o catálogo planejado dentro da view, para a pergunta “planejado + existe” parar na view. |
| G16 | Teto de 15 tool calls não foi respeitado em Q2 antes r2/r3 (19/24), Q3 depois r1 (16), Q5 depois r1 (17) | **ABERTO** | Medição deve descartar execuções acima do teto ou o harness deve bloquear a 16ª chamada; não conceder mais chamadas. |

## Lacunas e limitações conhecidas

- `docs/README.md` não existia no baseline (por isso a fase “antes” não tem ponto de
  entrada).
- O medido de Markdown no repositório (2,66 MB) difere do valor citado na missão (~16 MB).
- `backend/workers` ainda precisa ser confirmado como diretório real antes do Gate 1.

## Divergências da rodada editorial mobile (2026-12-06)

| # | Fontes | Divergência | Estado | Decisão |
|---|---|---|---|---|
| E1 | Protótipo `3-temporada-passe-de-elite-20-recompensas` × `mobile/src/screens/season.tsx` | Protótipo desenha 20 níveis e um “Passe de Elite”; a trilha real usa o tamanho devolvido por `/season/track` (30 no fallback) com trilhas `free`/`pass` | ABERTA | A UI desenha os níveis reais; fixar 20 seria inventar dado. Decidir 20 × 30 no produto. |
| E2 | Protótipo “Ativar Passe de Elite” × `wallet/pass` | Protótipo trata como compra única; o app tem assinatura trimestral com planos e franquia mensal | ABERTA | O CTA leva aos planos reais. Definir se “Passe de Elite” e “Passe JOGA” são o mesmo produto. |
| E3 | Protótipo de ranking por ELO × ADR de competitivo | Protótipo mostra ELO bruto, deltas de posição e sequência; o app expõe divisão/posição de jogador e troféus de clã | ABERTA | A UI não expõe ELO; usa posição, divisão, partidas e troféus. |
| E4 | Protótipo de home/partidas × `MatchSummary` | Protótipo mostra quadra, formato, preço, capacidade e placar; o contrato de partida não carrega esses campos | ABERTA | A UI usa data/hora, estado, participantes e presença. Avaliar extensão do contrato. |

## Divergências da rodada editorial web (2026-12-08)

| # | Fontes | Divergência | Estado | Decisão |
|---|---|---|---|---|
| W1 | `origin/main` × branches `feat/visual-base-web`, `feat/visual-web-login`, `feat/visual-web-orgs` (e equivalentes mobile) | Os branches partem de `435a683`, não são ancestrais da `main` e foram escritos antes do merge #142. A `main` já contém tokens, fontes, sidebar, login e organizações em versão posterior, além de tema, configurações, financeiro, observabilidade e nav mobile. Aplicar o diff do branch removeria milhares de linhas atuais. | ABERTA | Não mergear nem copiar em massa. Usar `git show`/`git diff` apenas como referência histórica. O Wave-01 parte da `main`. |
| W2 | `feat/visual-web-login` (`LoginPage.tsx:292-295`) × `main` (`LoginPage.tsx:292-309`) | O branch usa `<picture>` com PNG 382×512 e carrega uma imagem por tema; a `main` usa dois `<img>` 896×1200 (JPG) e o CSS alterna, carregando as duas. O commit `a83de6a` priorizou resolução. | ABERTA | Atual: fidelidade alta com dois `<img>`. Futuro: decidir `<picture>` com assets em alta para carregar só uma imagem. Não regredir a resolução. |
| W3 | `web/README.md:176-178` × `web/src/styles.css:57-173` | O README descreve “design system dark ... lime/coral, tipografia de sistema”; o código atual tem tema claro/escuro editorial, Anton + Plus Jakarta e um único vermelho `#C62828`. | ABERTA | Atual: código. Futuro: atualizar o README. Não reintroduzir lime/coral nem fonte do sistema. |
| W4 | `docs/brand/JOGA_EDITORIAL_DESIGN_SYSTEM.md:46-51` × `web/src/styles.css:83-87` | O design system define `success #166534`, `warning #92400E` e `error #B91C1C`; o painel mapeia `success`/`warning` para `--ink` e `danger` para `--accent-text` (“sucesso não é verde”). | ABERTA | Atual: painel sem verde. Futuro: decidir se o painel adota as cores semânticas do design system. Não trocar para verde sem decisão registrada. |
| W5 | Branches web (`THIRD_PARTY_NOTICES.md`) × `main` | Os branches adicionam um `THIRD_PARTY_NOTICES.md` na raiz com licenças de Anton, Plus Jakarta e Material Symbols; a `main` tem as licenças por fonte em `web/public/fonts/LICENSE-*`, sem o agregado. | ABERTA | Decidir se o agregado é requisito de distribuição. Não copiar o arquivo do branch cegamente, porque ele também lista ativos mobile. |

