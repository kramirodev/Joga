---
title: Protótipo editorial — aderência bidirecional entre visual e app
status: IMPLEMENTED
domain: product
verified_against: working-tree
verified_at: 2026-12-06
code_paths:
  - mobile/src/ui/theme.ts
  - mobile/src/ui/kit.tsx
  - mobile/src/ui/editorial.tsx
  - mobile/src/screens/core.tsx
  - mobile/src/screens/venues.tsx
  - mobile/src/screens/season.tsx
  - mobile/src/screens/social.tsx
  - mobile/src/screens/wallet.tsx
  - mobile/src/screens/queue.tsx
  - mobile/src/screens/entrance.tsx
  - mobile/App.tsx
adr_refs: []
supersedes: []
---

# Protótipo editorial — o que existe de cada lado

Este documento compara o protótipo `prototypes/joga-editorial-product-redesign` com o
app mobile **depois do merge da `main`** (catálogo v2, fila multi-entrada, roteamento de
fila, profile state, card share, temas e pedidos/bloqueios de amigos). Ele é
**bidirecional** de propósito:

1. **Está no visual e não está no app** — o protótipo inventou, ou antecipou, algo que a
   API/UI real ainda não tem. A decisão nunca é inventar dado: é implementar depois,
   remover ou substituir por um equivalente real.
2. **Está no app e não está no visual** — funcionalidade real que o protótipo não desenha.
   A função é preservada e a decisão diz **onde ela entra na composição** com o design
   system.

Regra aplicada no merge: `ours` (editorial) define a camada visual; `theirs` (`main`)
define funcionalidade, rotas, estados e contratos. Nenhum dos dois lados foi apagado por
inteiro. Quando um bloco da `main` não tem equivalente no protótipo, ele foi mantido com
`Page`/`Card`/`Btn`/`Badge`/`Txt` do design system.

## 1. ESTÁ NO VISUAL E NÃO ESTÁ NO APP

| Tela | Elemento | Direção | Status | Decisão | Dono |
|---|---|---|---|---|---|
| Home / Partidas / Detalhe | Nome da quadra (“Ibirapuera · Quadra 02”), formato (“3×3 Basquete”) e preço (“2 ingressos”) por partida | Protótipo → app | PENDING | Implementar depois de o contrato de `MatchSummary` expor `venue_name`, `format_id` e `ticket_cost`; até lá usar data/hora, estado e participantes reais | Backend + Produto |
| Home / Partidas | “4 / 6 confirmados” e “5/6 vagas” | Protótipo → app | PENDING | Expor `max_participants`/`capacity` no resumo; hoje a UI mostra “X / Y confirmados” com o total real de participantes | Backend |
| Detalhe da partida | Placar “21 × 16” e “+5 pontos de saldo” | Protótipo → app | PENDING | Criar contrato de placar por time se o produto quiser placar; hoje o herói mostra VITÓRIA/DERROTA/EMPATE de `final_result` | Backend + Produto |
| Detalhe da partida | “+24 / −18 ELO” por partida | Protótipo → app | NOT_APPLICABLE | ELO por partida é decisão de produto não exposta; manter ELO oculto | Produto |
| Detalhe | “Placar validado por ambos os capitães” | Protótipo → app | PENDING | Traduzir `captain_confirmations_visible`/agregado quando o resultado estiver aberto; não afirmar validação sem o dado | Backend + Mobile |
| Perfil | “6 insígnias conquistadas · 4 a conquistar” | Protótipo → app | PENDING | Expor o total do catálogo de insígnias; hoje a tela mostra apenas `badges.length` e o atalho “Ver todas” | Backend |
| Perfil | “São Paulo · SP” como identidade pública | Protótipo → app | PENDING | Só exibir `region.city/state` com opt-in explícito; hoje o rodapé usa a temporada | Produto + Mobile |
| Ranking | “1.480 ELO” e “▲ +2 posições” | Protótipo → app | NOT_APPLICABLE | ELO bruto continua oculto; se houver variação, expor `position_delta` no contrato | Produto + Backend |
| Ranking | “4V seguidas” no cartão do jogador | Protótipo → app | PENDING | Expor `win_streak` no ranking (hoje o cartão usa posição, divisão e partidas) | Backend |
| Ranking / Clã | Aba “Clãs” com posição e ELO de clã | Protótipo → app | IMPLEMENTED | Aba usa `GET /clans/ranking` real; unidade é troféus, sem ELO de clã | Mobile |
| Clã | “5 vitórias seguidas”, “Clã Verificado”, “Invicto em Casa” | Protótipo → app | PENDING | Criar selos/streak de clã no backend antes de exibir; a ficha real mostra troféus, membros, tag e política | Backend + Produto |
| Clã | “3 solicitações” no resumo | Protótipo → app | IMPLEMENTED | `GET /clans/{id}/requests` foi ligado e a linha “Pedidos de entrada” mostra a contagem real (ou “indisponível”) | Mobile + Backend |
| Social | “Solicitações (2)” e “Bloqueados (1)” com listas | Protótipo → app | IMPLEMENTED | Merge trouxe as abas reais com aceitar/recusar/cancelar/remover/desbloquear | Mobile |
| Social | “Convidar” em cada amigo | Protótipo → app | PENDING | Não existe convite direto nesta tela; o convite acontece no lobby. Manter “Ver perfil” até criar seleção de lobby | Produto + Mobile |
| Temporada | “Temporada 04 · Nível 14 · 14/30 · 82%” | Protótipo → app | IMPLEMENTED | Nível, XP e tamanho da trilha vêm do servidor; o protótipo desenha 20, o app desenha `track.levels.length` | Mobile |
| Passe de Elite | “20 recompensas” e itens fixos (Troféu Prata, Coroa de Divisão etc.) | Protótipo → app | PENDING | A trilha real é dinâmica (30 níveis no seed atual); decidir 20 × 30 e alinhar protótipo, backend e cópia | Produto + Backend |
| Passe de Elite | “Ativar Passe de Elite” como compra única | Protótipo → app | PENDING | Hoje o CTA leva ao Passe JOGA (assinatura) e vira “Gerenciar passe” quando ativo; decidir se são o mesmo produto | Produto |
| Carteira | “Franquia mensal / Comprados / Grátis (missão)” | Protótipo → app | IMPLEMENTED | Lotes reais com `source`, `remaining`, `expires_at`; novas assinaturas do catálogo v2 também aparecem | Mobile |
| Carteira | “Status: Plano Grátis / Assine para liberar a faixa completa” | Protótipo → app | IMPLEMENTED | Cartão de assinatura usa catálogo/legado real e estado de falha honesto | Mobile |
| Entrada | “Flag telefone” e “Simular vazio” | Protótipo → app | NOT_APPLICABLE | São controles de revisão do protótipo; o app usa flags de build | Produto |
| Entrada | Versão clara da foto de criar conta com tipografia JOGA atrás da silhueta | Protótipo → app | IMPLEMENTED | `auth.png` (768×1376) com cover central explícito, scrim de 58% e topo escurecido; o mesmo asset do protótipo | Mobile |
| Social | Variante 2 (três atletas no banco) | Protótipo → app | IMPLEMENTED | Arte `socialAlt` light e dark; o dark é um tratamento P&B da mesma cena, sem marca | Mobile |
| Cabeçalho | “Atualizado · 15s” | Protótipo → app | PENDING | Mostrar horário real da última atualização quando o estado existir; hoje o cabeçalho não promete atualização | Mobile |
| Home | “Missão da semana” com barra e CTA de resgate | Protótipo → app | IMPLEMENTED | Linha de missão usa `mission.progress/target` e `xp_reward` reais | Mobile |
| Global | Fundo com foto full-bleed atrás do herói em todas as telas | Protótipo → app | NOT_APPLICABLE | Cada arte tem enquadramento próprio; `ScreenHero` limita a arte à direita para não cobrir texto | Design + Mobile |

## 2. ESTÁ NO APP E NÃO ESTÁ NO VISUAL

| Tela | Elemento | Direção | Status | Decisão | Dono |
|---|---|---|---|---|---|
| Entrada | Preview de quadra + “Encontre sua próxima partida” + bullets do welcome antigo | App → visual | NOT_APPLICABLE | O herói editorial (foto + CRIE SUA CONTA) substitui o bloco de marketing; as ações reais (e-mail/telefone, termos, login, passkey) foram mantidas | Mobile |
| Entrada | Login por e-mail, código, senha, esqueci/redefinir, passkey, telefone, termos | App → visual | IMPLEMENTED | `Page brandHeader` + `AuthHead` + CTA em `footer`; métodos reais (passkey, e-mail, telefone, recuperação) preservados | Mobile |
| Entrada | Onboarding 1–3 (esporte, nível, quadra) | App → visual | IMPLEMENTED | `AuthHead` com passo, `Progress`, `Chip`/`Seg` e CTA fixo no `footer`; fluxo e estados reais preservados | Mobile |
| Fila | Passo 2 (casual/ranqueada, nível e quadra por formato) | App → visual | IMPLEMENTED | `SportConfigCard` com `Card`/`Chip`/`ChipRow`; resumo “Serão enviadas” e aviso de zero buscas preservados | Mobile |
| Fila | Múltiplas buscas simultâneas e continuidade (“busca ativa continua/cancela”) | App → visual | IMPLEMENTED | Lista compacta abaixo do resumo, com contagem real e texto de continuidade da `main` | Mobile |
| Fila | Buscas ativas / `queue-search` | App → visual | IMPLEMENTED | `Page brandHeader` + `AuthHead` “Buscas ativas”; tempos, reconexão, erro e cancelamento reais preservados | Mobile |
| Fila | Lobby encontrado, detalhe, T1, chat, convites, votação, cancelado/cheio | App → visual | IMPLEMENTED | `Page brandHeader` + `Kicker`; rotas, times, presença e chat preservados; telas de foco usam `immersive` | Mobile |
| Quadras | Descoberta, filtros, detalhe, reserva, T1/T2/T3, Pix, check-in, substitutos, disputa | App → visual | IMPLEMENTED | `Page brandHeader` com título Anton em todas as telas; `PaymentPix` usa `Card`/`Btn`/`Badge`/`TimerCard`; rotas e estados intactos | Mobile |
| Temporada | Passe de temporada do catálogo v2 (preço Pix/cartão, status) | App → visual | IMPLEMENTED | Cartão “Passe de temporada” inserido na visão geral, entre o herói e as missões, com `catalogStatusLabel` e `cents` | Mobile |
| Temporada | Missões detalhadas, streak, insígnias, inventário, resgate, bloqueios, retrospectiva | App → visual | IMPLEMENTED | `Page brandHeader` + título Anton em missões/insígnias/inventário/resgate; visão geral linka tudo | Mobile |
| Social | Pedidos recebidos/enviados, bloqueios e remoção de amigo | App → visual | IMPLEMENTED | Abas “Amigos / Solicitações / Bloqueados” com `Seg`, linhas com avatar, erro por linha e ações reais | Mobile |
| Social | `ClanRequests` (pedidos de entrada do clã) | App → visual | IMPLEMENTED | Linha “Pedidos de entrada” na ficha do clã (só admin), com contagem/estado de falha; rota `clan-requests` preservada | Mobile |
| Social | Descobrir/criar clã, entrar, membros/cargos, configurações, chat, convite, cheio | App → visual | IMPLEMENTED | `Page brandHeader` + título Anton; ficha do clã mantém herói editorial e `CardList` | Mobile |
| Perfil | Card compartilhável (`CardShareSheet`, story) | App → visual | IMPLEMENTED | Ícone de compartilhar monta `ProfileCard` 360×480 + story e abre a sheet; captura oculta fora do layout | Mobile |
| Perfil | “Ver como outro jogador”, copiar nome/tag, destaques do cartão | App → visual | IMPLEMENTED | Olho no header, “Copiar nome/tag” sob a ficha e insígnias em destaque no cartão | Mobile |
| Perfil | Evolução, quadras, passaporte, horários, personalização | App → visual | IMPLEMENTED | Entraram como chips de navegação abaixo das estatísticas | Mobile |
| Perfil | Modalidades e disponibilidade editáveis | App → visual | IMPLEMENTED | As duas linhas viraram `Pressable` para `sports` e `availability` | Mobile |
| Carteira | Assinatura do catálogo v2 e assinatura legada | App → visual | IMPLEMENTED | `CatalogSubscriptionCard` / `LegacySubscriptionCard` inseridos abaixo do cartão de passe; falha de catálogo tem card “INDISPONÍVEL” | Mobile |
| Carteira | Extrato com origem e sinal (+/−) | App → visual | IMPLEMENTED | Seção “Extrato” com `SourceBadge` (legado, devolução, grátis, cortesia, assinatura) | Mobile |
| Carteira | Custo por formato, reservas, checkout Pix, e-mail, estorno | App → visual | IMPLEMENTED | `Page brandHeader` + título Anton; `Card`/`Btn` reais preservados | Mobile |
| Sistema | Configurações, acessibilidade, segurança, privacidade, LGPD, suporte, offline/403 | App → visual | IMPLEMENTED | `Page brandHeader` + título Anton em todas; tokens substituem os hexes fixos do “Sobre” | Mobile |
| Global | Pull-to-refresh em listas | App → visual | IMPLEMENTED | `Page` ganhou `refreshControl` além de `brandHeader`/`footer`; o indicador não esconde conteúdo | Mobile |
| Global | Tema escuro por preferência + temas de arte | App → visual | IMPLEMENTED | `themePreference`/`themeSync` e `useEditorialArt` escolhem arte por tema; tokens escuros reauditados | Mobile |

## 3. Conflitos de intenção

Estes itens não são bugs de implementação: são decisões de produto que o protótipo e o
app respondem de formas diferentes. Quando `docs/_meta/OPEN_QUESTIONS.md` existir na
`main`, mover cada linha para lá; hoje o arquivo **não existe** nesta árvore.

| ID | Conflito | Lado visual | Lado app | Decisão necessária | Dono |
|---|---|---|---|---|---|
| E1 | Nome e tamanho do passe | “Passe de Elite”, 20 recompensas | Passe JOGA (assinatura) + trilha dinâmica de 30 níveis | Definir se são o mesmo produto; alinhar nome, 20×30 e contrato | Produto |
| E2 | Contrato de resumo de partida | Quadra, formato, preço e capacidade no cartão | `MatchSummary` sem esses campos | Expor `venue_name`/`format_id`/`ticket_cost`/`capacity` ou buscar lobby/booking | Backend + Produto |
| E3 | Semântica de streak | “Win streak 4 / vitórias seguidas” (partidas) | `progress.streak` documentado em semanas | Confirmar unidade e padronizar rótulo | Produto |
| E4 | Social dark da variante 2 | Protótipo dark não tem a cena do banco | App tem `social-alt` dark tratado em P&B | Manter o tratamento atual (decisão desta rodada) e substituir se o designer entregar arte oficial | Design |
| E5 | Total do catálogo de insígnias | “x a conquistar” | Só a lista conquistada é exposta | Expor total do catálogo | Backend |
| E6 | Solicitações/bloqueios de amigos | Listas e contadores no protótipo | Implementado no merge; contadores dependem de `loadSocial` | Manter e somar pedidos ao kicker quando a contagem estiver disponível | Mobile |
| E7 | ELO visível | ELO bruto e delta no ranking | ELO oculto por decisão de produto | Manter oculto; expor apenas posição/divisão/troféus | Produto |

## 4. Validação da rodada

```text
pnpm run typecheck     → sem erros
pnpm run lint          → sem avisos
pnpm run format:check  → limpo
pnpm test              → 185 testes passando
expo export --platform android → bundle gerado
```

## 5. Próximos passos

1. Resolver E1–E7 em `OPEN_QUESTIONS.md` quando o arquivo for criado no `main`.
2. Expor quadra/formato/preço/capacidade no resumo de partida (E2).
3. Expor total de insígnias (E5) e `win_streak` no ranking.
4. Fechar o restante da etapa 5.5 do handoff (quadras, reserva, pagamento Pix,
   check-in, resultado, disputa, configurações, LGPD) com o mesmo vocabulário visual.
