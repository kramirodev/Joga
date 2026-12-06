---
title: Protótipo editorial — aderência ao app e lacunas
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

# Protótipo editorial — o que foi implementado e o que não existe no app

Este documento fecha a rodada de implementação visual do protótipo
`prototypes/joga-editorial-product-redesign` no app mobile. O escopo foi **mobile**,
temas claro e escuro. O painel web do protótipo não foi tocado.

Regra aplicada: **funcionalidade existente foi preservada**, mesmo quando o protótipo não
a mostra. Onde o protótipo mostra um dado que o app não possui, a tela usa o dado real e
o texto foi escrito para não inventar número, placar, ELO ou preço.

## 1. Telas do protótipo implementadas

| Protótipo | Tela do app (`id`) | Situação |
|---|---|---|
| `0-auth-criar-conta` | `welcome` | Implementada com foto full-bleed, scrim e métodos reais de cadastro; enquadramento da imagem a corrigir |
| `1-jogar-home` | `home` | Implementada com herói, próxima partida, atalhos, missão e XP |
| `1-jogar-buscar-partida` | `queue` (passo 1) | Implementada com herói, grade de formatos, quadra, região e resumo |
| `2-partidas-lista` | `matches` | Implementada com herói, abas e linha do tempo |
| `2-partidas-detalhe` | `match-detail` | Implementada com resultado, times, presença e escalação |
| `3-temporada-visao-geral` | `season` | Implementada com nível gigante, progresso, missões e rodapé |
| `3-temporada-passe-de-elite-20-recompensas` | `season-track` | Implementada com herói, progresso e trilha vertical |
| `4-social-amigos` / `variante-2` | `friends` | Implementada com foto, navegação da comunidade e lista; arte pendente de troca para a variante 2 |
| `4-social-meu-cla` | `clan` | Implementada com ficha do clã, troféus, vestiário e membros |
| `4-social-ranking` | `ranking` | Implementada com herói, cartões “Você/Seu clã”, abas Jogadores/Clãs |
| `5-perfil-jogador` | `profile-me` | Implementada com anel de divisão, métricas, estatísticas e atalhos |
| `5-perfil-ingressos-carteira` | `wallet` | Implementada com herói de saldo, passe, lotes e atalhos |

As variantes `4-social-amigos` e `4-social-amigos-variante-2` foram unificadas na mesma
tela com uma única rota `friends`. Decisão de handoff: usar a **variante 2** como arte de
referência (três atletas de costas no banco). O tema escuro ainda precisa de um recorte
escuro dessa cena; ver `docs/development/HANDOFF_EDITORIAL_MOBILE.md` §5.2.

## 2. Sistema visual implementado

- **Paleta** em `mobile/src/ui/theme.ts`:
  - claro: `#FFFFFF` de fundo, `#F5F5F7` de superfície suave, `#171717` de tinta,
    `#59595E` de texto secundário, `#ECECEE` de divisor, `#C62828` de marca.
  - escuro: `#0E0E10` de fundo, `#1A1A1F` de superfície suave, `#F5F5F7` de tinta,
    `#A1A1AA` de texto secundário, `#27272D` de divisor, `#C62828` de preenchimento e
    `#EF4444` de texto de marca.
- **Tipografia**: Anton para display/números e Plus Jakarta Sans para corpo, carregadas
  localmente via `expo-font` (`mobile/assets/fonts/`). Escalas do protótipo viraram os
  variants `display`, `h1`, `h1xl`, `h2`, `num`, `label` etc.
- **Componentes**: cards suaves sem contorno, botões-pílula, chips suaves, badges-pílula,
  seletor segmentado com “pílula” branca e barra de progresso de 8 px.
- **Navegação**: a tab bar passou a ser um dock flutuante com borda e sombra, ícone ativo
  vermelho.
- **Cabeçalho**: `Page` ganhou `brandHeader` (wordmark JOGA + ponto vermelho, ações
  circulares e voltar à direita) e `footer` (CTA fixo fora do scroll).
- **Artes**: os PNGs do protótipo foram copiados para `mobile/assets/editorial/` em
  `light/` e `dark/`, com recorte próprio por tema. O scrim inferior usa gradiente SVG real.
- **Testes**: `src/ui/theme.test.mjs` foi atualizado para a nova paleta e mantém as
  verificações de contraste de texto, foco e preenchimento de marca.

Validação executada nesta rodada:

```text
pnpm exec tsc --noEmit         → sem erros
pnpm exec eslint .             → sem avisos
pnpm test                      → 115 testes passando
pnpm exec expo export --platform android → bundle gerado
```

## 3. O que o protótipo NÃO mostra e o app mantém

O protótipo cobre o “caminho feliz” de 12 telas. O app tem muito mais estados e fluxos.
Todos continuam existindo e apenas herdaram o novo sistema visual:

- **Entrada e identidade**: onboarding 1–3, login por e-mail, código de e-mail,
  criação de senha, esqueci/redefinir senha, passkey, telefone, termos, sessão expirada,
  troca de e-mail/telefone.
- **Fila e lobby**: busca passo 2 (casual/ranqueada, nível e quadra por formato), buscas
  ativas, múltiplas buscas simultâneas, lobby encontrado, detalhe do lobby, confirmação
  T1, chat do lobby, convites, votação, lobby cancelado/cheio.
- **Quadras e reservas**: descoberta, filtros, detalhe, reserva, T1/T2/T3, pagamento Pix,
  confirmado/recusado/expirado, cancelamento com prazo, check-in, substitutos, no-show,
  relato de resultado, segunda rodada, disputa e revisão.
- **Temporada**: missões detalhadas, sequência, insígnias, inventário, resgate de
  recompensa, nível bloqueado, item bloqueado por passe, retrospectiva, encerramento.
- **Social**: adicionar amigo, solicitações, bloqueios, descobrir clãs, criar clã, entrar,
  membros e cargos, configurações, chat do clã, ranking de clãs, notificações, denúncia,
  moderação e status de recurso.
- **Perfil**: editar perfil, editor de identidade e avatar, modalidades, disponibilidade,
  região e CEP bloqueado.
- **Carteira**: extrato detalhado, custo por formato, pacotes, checkout Pix, e-mail de
  pagamento, ingressos insuficientes, passe (planos, checkout, gestão, atraso) e estorno.
- **Sistema**: configurações, acessibilidade (fonte, alvo grande, movimento reduzido),
  personalização, segurança, dispositivos, privacidade, CPF, exportação/exclusão LGPD,
  suporte, sobre, offline, erros 403/genérico, carregamento, conta suspensa e recurso,
  atualização obrigatória.

## 4. O que o protótipo inventou e o app real não tem

A tabela abaixo é a parte mais importante desta rodada: ela separa **ficção do protótipo**
de **dado real**. A coluna “aplicado” descreve o que a implementação faz hoje.

| Tela | Elemento do protótipo | O que o app tem de verdade | Aplicado nesta rodada | Sugestão de produto |
|---|---|---|---|---|
| Home / Partidas / Detalhe | Nome da quadra (“Ibirapuera · Quadra 02”), formato (“3×3 Basquete”) e preço (“2 ingressos”) por partida | `MatchSummary` traz `state`, horários, `my_status` e participantes; **não** traz quadra, formato nem preço | Cartão mostra data/hora, estado, nº de jogadores, confirmados e horário de check-in | Incluir `venue_name`/`format_id`/`ticket_cost` no contrato de partidas ou buscar o lobby/booking relacionado |
| Home / Partidas | “4 / 6 confirmados” e “5/6 vagas” | Participantes existem; **capacidade** não vem no resumo | Mostra “X / Y confirmados” com o total de participantes; sem denominador de vagas | Expor `max_participants`/`capacity` no resumo da partida |
| Detalhe da partida | Placar “21 × 16”, “+5 pontos de saldo”, “+24/−18 ELO” | `ResultView` traz apenas `final_result` (`TEAM_1`, `TEAM_2`, `DRAW`) e agregado de votos | Herói mostra VITÓRIA/DERROTA/EMPATE; times aparecem por nº de jogadores e elenco | Se o placar for necessário, criar contrato de placar por time; ELO por partida não é exposto hoje |
| Detalhe | “Placar validado por ambos os capitães” | Existe quórum/confirmação de capitães no fluxo de resultado, mas não no texto do resumo | Texto sobre presença e resultado registrado | Traduzir `captain_confirmations_visible`/`aggregate` quando o resultado estiver aberto |
| Perfil | “Win streak 4 / vitórias seguidas” com semântica de partidas | `progress.streak.current/best` existe, mas a documentação da temporada trata a sequência em semanas | Rótulo “Win streak” com o valor real da API | Confirmar a semântica (partidas × semanas) e alinhar rótulo/documentação |
| Perfil | “6 insígnias conquistadas · 4 a conquistar” | Lista de insígnias existe; **total do catálogo** não é exposto | Mostra apenas `badges.length` e link para todas | Expor catálogo/total de insígnias para calcular “a conquistar” |
| Perfil | “São Paulo · SP” | `profile.region` tem cidade/UF | Rodapé usa a contagem da temporada; cidade não é duplicada | Se a cidade for identidade pública, exibir `region.city/state` com opt-in |
| Ranking | “1.480 ELO”, “▲ +2 posições”, “4V seguidas” | Ranking expõe posição, divisão e partidas; clã expõe troféus. ELO bruto não é exposto (decisão de produto) | Posição, divisão, partidas e troféus reais | Manter ELO oculto; se precisar de variação, expor `position_delta` e `win_streak` |
| Ranking | Aba “Clãs” com posição/ELO de clã | Existe `GET /clans/ranking` com posição e troféus por formato | Aba Clãs carrega o ranking real de clãs e destaca o seu | Manter troféus como unidade; não inventar ELO de clã |
| Clã | “5 vitórias seguidas”, “Clã Verificado”, “Invicto em Casa”, “420 troféus” | `Clan` tem nome, tag, descrição, política, membros, máximo e troféus | Ficha mostra troféus, membros, tag e política; sem selos | Criar selos/streak de clã no backend antes de exibir |
| Clã | “18/25 membros”, “3 solicitações” | Membros/máximo existem; solicitações de clã têm endpoint, mas a tela não as lista | Mostra `members/max` e lista de membros; sem contador de solicitações | Ligar `GET /clans/{id}/requests` e mostrar pendências |
| Social | “Solicitações (2)” e “Bloqueados (1)” com listas | API tem `requestFriend`, `acceptFriend`, `removeFriend`, `block`, `unblock`; a tela atual só lista amigos | Abas mostram estado vazio honesto (“Nenhuma solicitação pendente”) | Implementar listas reais de solicitações e bloqueados |
| Social | “14 amigos · 2 solicitações · Paulista Ballers” no kicker | Amigos e clã existem; contagem de solicitações não | Kicker mostra só a contagem real de amigos | Somar solicitações quando a lista for ligada |
| Social | “Convidar” em cada amigo | Não há convite direto de amigo para lobby nessa tela; o convite acontece no lobby | Ação vira “Ver perfil” | Criar convite rápido com seleção de lobby, ou manter “Ver perfil” |
| Temporada | “Temporada 04 · Nível 14 · 14/30 · 82%” | Código da temporada, nível e XP são reais; o total de níveis vem da trilha | Usa `track.levels.length`, nível e XP reais | Nenhuma |
| Passe de Elite | “20 recompensas”, itens fixos (Troféu Prata, Coroa de Divisão etc.) | Trilha real tem 30 níveis (ou o que o servidor devolver), trilhas `free`/`pass`, itens e ingressos reais | Trilha renderiza todos os níveis reais, com estado resgatado/disponível/bloqueado | Decidir se o produto terá 20 ou 30 níveis e alinhar protótipo, backend e cópia |
| Passe de Elite | “Ativar Passe de Elite” como compra única | O app tem assinatura trimestral (“Passe JOGA”) com planos e franquia mensal | CTA “Ativar Passe de Elite” leva aos planos reais do passe; com passe ativo vira “Gerenciar passe” | Se “Passe de Elite” for outro produto, criar contrato próprio; senão renomear para “Passe JOGA” |
| Carteira | “Franquia mensal / Comprados / Grátis (missão)” com validade | Lotes reais têm `source`, `remaining`, `expires_at` | Lista de lotes real + somas por origem | Nenhuma |
| Carteira | “Status: Plano Grátis / Assine para liberar a faixa completa” | `pass` existe com `plan_code`, `status`, entregas | Cartão mostra status real ou “Plano Grátis” | Nenhuma |
| Entrada | “Flag telefone” e “Simular vazio” | São toggles de revisão do protótipo; o app usa flags de build | Não foram implementados | Manter fora do app de produção |
| Entrada | Concordância com termos em texto simples | O app tem tela `terms` e versão de termos | Texto leva para `terms` | Nenhuma |
| Cabeçalho | “Atualizado · 15s” | Partidas recarregam a cada 15 s | Texto fixo no cabeçalho | Mostrar horário real da última atualização se houver estado |

## 5. Funcionalidade que existe na API e ainda não aparece na UI

Estes itens não são “invenção do protótipo”; são lacunas reais do app que o protótipo
acabou revelando:

- **Solicitações de amizade**: `POST /friends/requests`, `POST /friends/requests/{id}/accept`
  e `DELETE /friends/{id}` existem; a tela `friends` não lista pedidos recebidos.
- **Bloqueios**: `POST /blocks` e `DELETE /blocks/{id}` existem; a aba “Bloqueados” é
  apenas estado vazio.
- **Solicitações de clã**: `GET /clans/{id}/requests` e `.../decide` existem; a ficha do
  clã não mostra pendências.
- **Ranking de clãs**: já consumido na aba “Clãs” desta rodada.
- **Resumo de partida com quadra**: o lobby/booking tem quadra e preço, mas o resumo da
  partida não os carrega. Um join no backend evitaria nova chamada por item.

## 6. Decisões e limites desta implementação

1. **Fidelidade sem inventar dado.** Onde o protótipo mostrava número inexistente
   (placar, ELO, capacidade, selos), a tela usa o dado real e um rótulo honesto. Não há
   mock de produção.
2. **Duas etapas da busca.** O protótipo mostra a busca em uma tela; o app tem passo 1
   (formatos/quadra) e passo 2 (modo, nível e quadra por formato). O passo 1 foi
   redesenhado como o protótipo; o CTA continua “Continuar” para não prometer que a busca
   já foi enviada.
3. **Trilha com o número real de níveis.** O protótipo desenha 20; a tela desenha o
   tamanho real da trilha. A “linha preenchida” é medida por `onLayout` para não depender
   de porcentagem em container automático.
4. **Tema escuro/claro.** As artes têm recortes separados por tema; o scrim da entrada é
   escuro nos dois temas, como no protótipo.
5. **Acessibilidade.** Contraste de texto, foco e preenchimento de marca foram cobertos
   pelo teste de tema. A escala de fonte e o alvo grande continuam valendo porque `Text`,
   `Btn`, `Chip` e `Page` mantêm as props de acessibilidade existentes.
6. **Fora do escopo.** Painel web, onboarding, telas de sistema e fluxos de pagamento não
   foram redesenhados linha a linha; herdaram apenas tokens e componentes.

## 7. Próximos passos sugeridos

1. Decidir o contrato de **resumo de partida**: quadra, formato, preço e capacidade.
2. Confirmar a semântica de **streak** (partidas × semanas) e padronizar o rótulo.
3. Expor **total do catálogo de insígnias** para a ficha do perfil.
4. Ligar **solicitações e bloqueios** na tela Social (a API já existe).
5. Definir se **“Passe de Elite”** é o mesmo produto do **“Passe JOGA”**; se não for,
   criar contrato e tela próprios.
6. Decidir **20 × 30 níveis** da trilha e alinhar protótipo, backend e textos.
