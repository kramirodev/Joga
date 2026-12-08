# Pendências abertas do JOGA

**Atualizado em:** 8 de dezembro de 2026

Backlog detalhado do Mercado Pago e dos contratos: `docs/BACKLOG_MERCADO_PAGO_E_CONTRATOS.md`.
Pendências jurídicas, fiscais e regulatórias: `docs/JURIDICO_PENDENCIAS.md`.

Este arquivo consolida o que ficou aberto após as Fases 11–17, com a 14D como protótipo, a 15 como proposta técnica local e a 14E como transição obrigatória da ADR 0049. Não substitui `PLANS.md`, os ADRs nem os arquivos de fase; serve como painel de acompanhamento.

## Bloqueios externos

| Pendência | Fase | Impacto | Próximo passo |
|---|---|---|---|
| Mercado Pago no protótipo | 14 | PSP do protótipo com jogadores reais (ADR 0048); validação live, reembolso real e conciliação pendentes | Fase 14B; credenciais e webhook público |
| KYC contratual do fornecedor | 12B/14B | Reserva paga não pode abrir sem chave de repasse validada; o KYC do modelo C é da fase comercial | Decidir contrato e onboarding; escrow na 19A |
| SMS real | 10/19 | Login real depende de OTP | Escolher provedor, custo, antiabuso e LGPD |
| Push real | 10/19 | Notificações de prazo e resultado | Configurar APNs/FCM e credenciais |
| Central de notificações | 9D/17C | **Implementada** no app e no painel; backend separa canais | Testar leitura e push real |
| Mapas | 10/19 | Camada visual de descoberta | Pode esperar; usar lista/distância no início |
| CNPJ/MEI e revisão jurídica | 14B/19 | Dinheiro real e contratos | Definir entidade, contador e parecer jurídico |
| Storage de fotos de produção | 12A/19 | Fotos privadas e retenção | Escolher storage, criptografia e backup |

## Pendências de produto e engenharia

| Pendência | Fase | Estado |
|---|---|---|
| T2 em horário comercial | 13E/14B | **Implementado** com expediente, feriados e fechamentos; falta validar casos de borda |
| T2 máximo de 60 min | 13B/14B | **Implementado** em 2026-11-09 (ADR 0039) |
| T3 configurável por estabelecimento | 13B/14B | Hoje usa configuração global |
| Política consolidada de cancelamento, substituição e ausência | 14B/15 | **Definida na ADR 0039**, que supera a ADR 0038; fatias 1–6 implementadas no backend |
| Fila de substitutos e timers T4–T9 | 13B/15 | Fatias 1–6 implementadas (fila, chamada automática, T4/T5, cancelamento, expiração, atribuição/pagamento, paid seat e presença T6–T9) |
| Adaptação de formato (4x4 + rodízio) | 13B/15 | **Recomendação automática implementada** (`players_per_team`/`formation_note`); rodízio controlado não existe |
| Vaga paga em no-show | 15 | **Implementada**: substituto `WAIVED`/`covered_by_payment_id`, sem nova cobrança |
| Presença por GPS/geofence | 13B/15 | **Implementada** com `lat/lng` obrigatórios no cadastro e fallback `UNVERIFIED` → estabelecimento; capitão não confirma |
| Trust Factor interno | 17 | **Implementado** na ADR 0041: −30 no-show, −7 cancelamento pós-confirmação, −2 pré-pagamento, recuperação não linear e restrição ranqueada |
| Faixas de trust no matchmaking (ADR 0086) | 8/17 | **IMPLEMENTED**: soft banding na fila casual em `backend/app/modules/matchmaking/service.py:47` e `:122` (defaults 80/50, alargamento em 3/8 min); ranqueada e lobby fechado ficam fora; calibração no piloto |
| Honra pós-partida (ADR 0084) | 17 | **IMPLEMENTED** (backend + app): `MatchHonor`/`MatchHonorSubmission`, `POST/GET /matches/{id}/honors` em `backend/app/api/v1/matches.py:268` e `:287`, tela em `mobile/src/screens/honor.tsx:40`; Trust Factor consome `honor_received` em `backend/app/modules/ratings/trust.py:110`; sem contador público, selo, ranking ou MMR |
| Índice de confiabilidade comercial da quadra (ADR 0090) | 8/17/19 | **PLANNED_CONFIRMED**: aprovado em 08/12/2026, não implementado; número interno só admin, pirâmide quadra → estabelecimento → organização por agregação derivada, uso suave em matchmaking/descoberta e revisão humana de repasse; ver [`docs/product/CONFIABILIDADE_COMERCIAL_DA_QUADRA.md`](product/CONFIABILIDADE_COMERCIAL_DA_QUADRA.md) |
| Tema do app e card do perfil (ADR 0085) | App/UI | **PLANNED**: separar tema (claro/escuro) do card do perfil, persistir `app_theme` e `profile_card_id` em campos separados, seletor com prévia do card e migração dos temas decorativos para cards |
| UI de presença/check-in no mobile | 13B/19 | Backend e telas implementados (`checkin-pre`, `checkin-presence`, `checkin-fallback` e `checkin-denied` em `mobile/src/screens/venues.tsx:3592`); revisão LGPD pendente |
| Reversão/ajuste da ADR 0038 no código | 15 | **Concluída**: coluna, migração, lógica e testes da ADR 0038 foram removidos |
| Repasse à quadra em desistência pós-confirmação | 14B/15 | **Decidido em 17/11/2026**: antes do cutoff há devolução integral e sem repasse; depois do cutoff/no-show não há devolução, a quadra recebe integral e o repasse continua |
| Check-in por localização e retenção LGPD | 19 | Check-in por localização implementado (ADR 0039); revisão jurídica da retenção pendente |
| Termos de uso e tela de pagamento com exemplos de cancelamento/substituição/ausência | 19 | Pendente de revisão jurídica |
| Reembolso real, MED e chargeback | 14B/15 | MED tem política aprovada (bloquear repasse + receivable + evidência + prazo, sem clawback); execução real fica na 14B |
| Conciliação periódica com PSP | 15 | Conciliação interna de referência; comparação com PSP real pendente |
| Repasse ao fornecedor | 15 | **Implementado como elegibilidade** em `starts_at + 2h` (ADR 0040); transferência real/PSP e comprovante real pendentes |
| Janela de contestação antes/depois do repasse | 15 | **72 h aprovadas e persistidas** como snapshot em `venue_releases.dispute_deadline` e `financial_disputes.deadline_at` |
| Extrato/recibos/comprovantes reais | 15 | Extrato interno e NFS-e placeholder por reserva implementados; comprovante real `bank:<e2e_id>` + PDF privado pendente; `simulated:<release_id>` só em teste |
| Interface financeira completa do fornecedor | 15 | **Backend sobre o ledger em reais entregue**; 15B pendente de painel; exportação e comprovante real pendentes |
| Jornada mobile completa de reserva/quadra | 13B/13C | Vitrine, criação e pagamento existem no app; faltam cancelamento, presença, substituição e correção do pagador | Completar fluxo e testes |
| Revisão independente de fotos | 17 | Revisão inicial é feita pela organização |
| CEP do estabelecimento | 13F | **Fases 1 e 2 implementadas**: endpoint autenticado, BrasilAPI, cache, rate limit, `postal_code`/proveniência no venue e rebaixamento para `manual`. Mapa e pino ajustável pendentes | Implementar mapa/pino no painel |
| Provedor de geocoding de produção | 13F | BrasilAPI atende a Fase 1; Nominatim/Google e orçamento ainda não decididos |
| Precisão da coordenada da BrasilAPI | 13F | Coordenadas de bairro são rotuladas como `street`; CEPs vizinhos podem receber o mesmo ponto | Avaliar `approximate` ou provedor por endereço |
| Fallback de CEP/geocoding | 13F | BrasilAPI agrega Correios/ViaCEP/WideNet e devolve 404/504 quando todos falham; não há segundo provedor | Decidir ViaCEP (endereço) e Nominatim (coordenada) |
| Catálogo de identidade por ícones | 17 | Decisão registrada; implementação pendente |
| Kit da partida | 5/6/13 | Decisão registrada: **não bloqueia o lobby**; itens fixos são do estabelecimento. Implementação pendente |
| Catálogo definitivo de equipamento | 13/17 | Pendente; catálogo inicial (bola/rede) definido na ADR 0030 |
| Redirecionamento de quadra em recusa/expiração | 14B | Pendente |
| Limite de substituições | 14B | Pendente |
| `p_t` dinâmico por Trust Factor | 15/17 | Hipótese registrada na ADR 0036; não aprovada |
| Score de risco de pagamento | 15/17 | Só após dados reais de MED/chargeback |
| Integração da conclusão com o ciclo da partida | 15 | Hoje é ação operacional do estabelecimento |
| Testes de UI mobile | 19 | Ainda manuais |
| LGPD e retenção definitiva | 19 | Revisão jurídica pendente. Base legal e prazos do CPF estão descritos em `docs/PRIVACIDADE_CPF_E_RETENCAO.md` (Etapa 14E-E); a política definitiva depende de parecer |
| Ledger de dupla entrada integrado | 14E | **Feito nas Etapas 6/7/6b/9**: compra, confirmação, devolução, repasse, passe e vagas por passe/grátis/admin lançam no ledger; saldo lido exclusivamente dos lotes + ledger; `ticket_balances` é view e o extrato do fornecedor é projetado do ledger duplo. |
| Taxa/preço em duas linhas | 14E | `compute_fee_cents` calcula e a reserva persiste `venue_price_cents`/`fee_cents`/`fee_percent_applied`/`total_cents` desde `m7d8e9f0a1b2`; o rateio usa `total_cents` e o repasse usa `venue_price_cents`. |
| CPF e NFS-e | 14E/19A | **CPF entregue na Etapa 8**: cifrado (AES-256-GCM, chave fora do banco) em `user_profiles` e snapshot por tomador em `fiscal_document_takers`; NFS-e segue intenção `pending_manual` por reserva, sem emissor/município |

## Crédito JOGA, 14E e NFS-e (ADR 0042/0049)

O modelo de crédito foi implementado como protótipo pelas fatias 14D.1–16, mas a ADR 0049 substitui a unidade de conta, o preço e a custódia. A **Fase 14E** é obrigatória antes de 14B/15 e de qualquer dinheiro real. O PSP do protótipo é o **Mercado Pago**; Inter PJ e Pagar.me ficam para o futuro.

| Pendência | Bloqueia | Próximo passo |
|---|---|---|
| Parecer fiscal: base de cálculo da comissão, ISS por município, retenção pelo tomador, IBS/CBS na transição | Produção com dinheiro real | Contador e advogado tributário |
| Parecer jurídico: intermediação, escrow, insolvência, 7 dias do CDC | Contrato e termos de uso | Advogado |
| Ledger de dupla entrada integrado | 14E | **Feito nas Etapas 6/7/6b** para os fluxos cobertos, incluindo passe/grátis/admin |
| Preço em duas linhas e taxa persistida | 14E | `venue_price_cents`, `fee_cents`, `fee_percent_applied`, `total_cents` |
| Migração de lotes para saldo monetário | 14E | **Feita na Etapa 6**: abertura `Σ remaining × unit_price_cents` contra `opening_equity`; lotes continuam em tickets e `unit_price_cents` só serve à abertura/reembolso |
| CPF e NFS-e | 14E/19A | **CPF feito na Etapa 8** (`/me/cpf`, chave em configuração, máscara como única exibição); NFS-e é intenção `pending_manual` com um tomador por jogador; definir município/emissor na 19A |
| Custódia B→C e escrow | 19A | Contratar fornecedor de C |
| Reembolso parcial e política de passe/pacote | 14E/14B | **Não existe por decisão de 17/11/2026**: o rateio é integral por jogador e o valor da quadra é sempre integral; `refund_type=PARTIAL` fica sem uso e pode ser removido em migração futura |
| Programa de ingressos grátis (1 a cada 5 níveis no free, 2 no passe) | Definido | Medir custo real e conversão no piloto |
| Busca por CEP restrita ao passe | Definido | Definir exceção para mudança de cidade |
| Reajuste de preço e pausa do fornecedor | ADR 0042 §9 | Implementação no painel pendente |
| Nível da temporada e streak | Passe | **Definido na ADR 0043**: bronze/prata/ouro por nível, reseta; streak persiste |
| Venda do passe no meio da temporada e pro-rata | 14D.12 | **Implementado como três meses a partir do pagamento**; decidir restrição de janela |
| Conciliação de `purchase_payments` com o extrato do PSP | 14D.13/14B | Rotina interna implementada; falta comparação com PSP real |
| Lotes e validade | 14D.16/14E | Passe mensal e grátis de temporada; comprado sem validade. `ticket_lots.period` existe e o backfill de passe está em `m7d8e9f0a1b2`. |
| Recibo e comprovante do passe | 14D.12/19A | Depende de revisão fiscal |

## Estatísticas e inteligência de rede (ADR 0045)

A ADR 0045 esclarece a ADR 0043 §7 e §10 e detalha as estatísticas do passe e o painel de rede. O MMR bruto continua oculto (ADR 0025): "MMR" nas estatísticas é a leitura visível — divisão, progresso e posição. **Estatística essencial, histórico por quadra, passaporte e painel de rede implementados (14D.15).** Falta a camada visual e a calibração.

| Pendência | Bloqueia | Próximo passo |
|---|---|---|
| Evolução da divisão/progresso no mobile | 14D | Série existe em `rating_events`; falta o gráfico |
| Estatísticas do passe | 14D | **Histórico por quadra e passaporte implementados**; faltam evolução e retrospectiva |
| Inteligência de rede | 14D | **Implementada em faixas (14D.15)**; faltam densidade competitiva e tendência |
| Amostra mínima de 20 partidas em 30 dias | 14D | **Implementada**; calibrar no piloto |
| Horários com mais vaga por quadra | 14D | Depende da agenda de reservas |
| Estatísticas após o fim do passe | 14D | Definir o que permanece visível e o que é bloqueado |
| Painel B2B de ocupação | 15/14D | Definir acesso, preço e escopo |

## Clãs no MVP (ADR 0044)

Clãs e troféus deixam de ser fase posterior e passam a integrar o MVP, como pré-requisito do primeiro evento de marketing. **Backend implementado em 2026-11-13 (ADR 0046).**

| Pendência | Bloqueia | Próximo passo |
|---|---|---|
| Corte mínimo de moderação de chat de clã | Lançamento da Fase 16 | **Implementado**: denúncia, ocultação imediata, revisão de admin e registro; falta consequência para denúncia falsa (Fase 17) |
| Tamanho de clã, limites de entrada e regra de troca | Modelo de dados | **Definido**: 30 membros, aprovação, carência de 7 dias |
| Temporada de troféus e sua relação com a temporada trimestral | Troféus | **Definido**: mesma temporada trimestral, por formato, com snapshot |
| Fórmula de troféus | Troféus | **Definida como 50/30/20** (vitória/empate/derrota), 10 melhores membros e 7 dias de permanência; calibrar no piloto |
| Data-alvo do primeiro evento de marketing | Critério de saída da Fase 16 | Produto |
| Catálogo cosmético por temporada (livre, XP, passe) e balanceamento de XP | Customização | Modelo técnico em `docs/ESPECIFICACAO_TEMPORADA_E_CATALOGO.md`; falta arte e calibração |
| UI mobile de clã, chat e troféus | Fase 16 | **IMPLEMENTED** (app): `clan`, `clan-discovery`, `clan-create`, `clan-join`, `clan-requests`, `clan-members`, `clan-settings`, `clan-chat` e `clan-ranking` em `mobile/src/screens/social.tsx:7199`; testes de UI seguem manuais |

## Moderação (Fase 17A)

| Pendência | Bloqueia | Próximo passo |
|---|---|---|
| Denúncia de perfil no lobby | 17A | **Implementada**: categorias, até 5 mensagens do alvo, limite diário e triagem determinística |
| Revisão humana | 17A/17C | **Implementada por CLI e painel web separado**; operadores em `moderation_operators` e bootstrap por `JOGA_MODERATION_ADMIN_USER_IDS` |
| Medidas reversíveis | 17A/17B | **Implementado**: aviso, restrição ranqueada e suspensão temporária de 1–30 dias; suspensão permanente fora da fatia |
| Recurso | 17A | **Implementado**: alvo recorre e outro operador decide; recurso aceito revoga a medida |
| IA de moderação | 17C | **Não usar IA paga**; avaliar modelo local/open-source após dataset rotulado |
| Denúncia falsa e limite por jogador | 17B | **Implementado**: 3 improcedentes em 30 dias geram cooldown de 7 dias |
| Suspensão temporária | 17B | **Implementada**: bloqueia autenticação e reativa por script ao fim do prazo |
| Suspensão permanente | 17C | Pendente de política, dupla revisão e revisão jurídica |
| Retenção/LGPD de contexto e evidências | 17B/19 | **Redação provisória em 180 dias**; revisão jurídica final pendente |
| Painel interno de moderação | 17C | **Implementado** em `/moderation`, separado do JOGA y GESTÃO; central interna pronta no backend (`/moderation/notifications`) | Consumir a central interna no painel |

## Reescopo das Fases 11–15 (ADR 0042/0043)

As fases 11–15 foram desenhadas para **reserva paga por participante**. A ADR 0042 mudou a cobrança, o reembolso e o recebedor; a ADR 0049 mudou a unidade de conta, o preço e a custódia. A 14D é protótipo do crédito; a **14E** é o reescopo obrigatório.

| Fase | Divergência | O que fazer | Estado |
|---|---|---|---|
| **12A** | A faixa/teto era tratada como preço | Preço do espaço + taxa em reais; faixa/tabela apenas como exibição/conversão | **Parcial (14D.1)**: faixa implementada; reclassificação para exibição na 14E |
| **12B** | Escopo era KYC de recebedor de marketplace | Cadastro de fornecedor: CNPJ, chave Pix de titularidade e contrato | **Técnico implementado (14D.2)**: CNPJ, chave tipada e `payout_ready`; falta KYC contratual/escrow |
| **13** | T3 = bloqueio **e pagamento** | T3 é janela de confirmação; no crédito não há cobrança na reserva | **Implementado (14D.5)**: T3 é janela de confirmação e a quitação é por crédito |
| **14A** | Uma cobrança Pix **por participante** | Compra de crédito/passe; `purchase_payments` | **Implementado (14D.13)** como protótipo; migrar para ledger em reais na 14E |
| **14C** | Reembolso **integral em dinheiro** | Devolução em crédito; dinheiro só nos 7 dias do CDC | **Parcial (14D.6)**: devolução em crédito; reembolso de passe/pacote pendente |
| **14E** | Tabela 2D como unidade de consumo; leitura validada por flag | Duas linhas, ledger de dupla entrada, CPF/NFS-e | **Etapas 0-11 e 6b entregues**; revisão/commit pendentes |
| **15** | Extrato de **liberação de recebedor** | Extrato de **repasse ao fornecedor** sobre ledger em reais | Backend refeito sobre o ledger (Etapa 10); painel e 14B pendentes |
| **10** | Threat model cita PSP/reservas antigos | Atualizar para MP, custódia B/C, crédito e NFS-e | **Atualizado em 16/11** |

**Fases 0–10 não mudam.** Identidade, perfil, matchmaking, partidas, resultados, MMR e tempo real são indiferentes ao meio de pagamento.

**Fase nova:** `14E — Realinhamento da ADR 0049` foi criada no `PLANS.md`; `14D` permanece como protótipo do crédito, e `14B` passa a ter escopo formal de hardening do Mercado Pago.

**Risco de execução:** a 13 e a 14A estão implementadas com testes. Mexer no T3, no crédito e no modelo de cobrança derruba cobertura existente. Tratar como reescopo de fase, com arquivo próprio em `harness/build/`, não como patch.

## Decisões financeiras da Fase 15 (17/11/2026)

A implementação 15A está entregue no backend e a 15B está pendente de painel. As
decisões abaixo foram tomadas em 17/11/2026; o que ainda depende de fase futura
está marcado explicitamente.

| Item | Situação | Observação |
|---|---|---|
| Repasse | **Definido** | `starts_at + 2h` (ADR 0040), como elegibilidade; transferência real na 14B |
| Janela de contestação | **Aprovada: 72 h** | `JOGA_DISPUTE_WINDOW_HOURS=72`, persistida como snapshot; não recalcular |
| Decisão de contestação | **Definida** | Operador interno em `JOGA_REVIEW_OPERATORS`; o fornecedor não decide a própria contestação |
| Divergência marcada como `FAILED` | Técnica | Ainda sem procedimento oficial; não corrigir saldo manualmente |
| Custódia | **Modelo B com Inter PJ** | Escrow/modelo C e KYC ficam para a fase comercial |
| MED/chargeback | **Política aprovada** | Bloquear repasse, criar receivable do jogador, evidência e prazo; sem clawback da quadra; fluxo real na 14B |
| Reembolso parcial | **Não existe** | O rateio é integral por jogador; `PARTIAL` do schema fica sem uso e pode ser removido em migração futura |
| Contestação de valor pelo jogador | **Atendimento/suporte** | Não é fluxo automático de devolução; a disputa financeira é da quadra contra o repasse |
| NFS-e | **Especificada; automatizar depois** | Duas notas por jogador: quadra (`space_charge`) e JOGA (`fee_charge`, município do Rio); provedor, código, alíquota e retenção em configuração |
| CPF | **Formato no perfil; existência antes da 1ª confirmação** | Provedor de verificação, status e DPA/LGPD ficam para a implementação; não é exigido na transferência à quadra |
| Comprovante de repasse | **Especificado** | `bank:<e2e_id>` + PDF do JOGA em storage privado; `simulated:<release_id>` só em teste |
| Pareceres jurídico/fiscal | **Ignorados no protótipo** | Revisão obrigatória antes de dinheiro real |
| PSP real e conciliação externa | Pendente | 14B |

### Relógios distintos

| Relógio | Mede | Estado |
|---|---|---|
| Pagamento (T3) | Janela para pagar dentro do bloqueio da quadra | Requisito definido (estimativa inicial de 60 min) |
| Cancelamento (T5/cutoff) | Até quando é possível cancelar com reembolso/substituição | **Implementado** — configurável, padrão 6 h antes (`JOGA_CANCELLATION_CUTOFF_HOURS`) |
| Substituição (T4) | Quanto tempo o matchmaking tem para achar substituto | **Implementado** — 25% do tempo restante, piso 30 min, teto 12 h |
| Presença (T7/T8) | Pré-check-in e confirmação no local | **Implementada** na ADR 0039 (GPS/estabelecimento); UI mobile pendente |
| Contestação | Janela para o estabelecimento contestar valores/repasse | **72 h aprovadas e persistidas**; snapshot em `venue_releases`/`financial_disputes` |
| Repasse/liberação | Quando o valor fica disponível e quando é transferido | **Definido na ADR 0040** (`starts_at + 2h`) e implementado como elegibilidade; transferência real pendente |

A implementação usa `eligible_at = starts_at + release_delay_hours` (padrão 2 h, ADR 0040) e permite contestação enquanto a liberação está `PENDING`, dentro do snapshot de 72 h. A matriz de cancelamento é: antes do cutoff, devolução integral e sem repasse; depois do cutoff/no-show, sem devolução, quadra integral e repasse; quadra que cancela devolve tudo e não recebe; contestação aberta congela o repasse.

## Catálogo v2 P1 (ADR 0079/0080, 28/11/2026)

- **Recorrência/card-on-file:** cartão do P1 é compra avulsa de 1 mês; decidir se liga recorrência e sob qual contrato do Mercado Pago.
- **CDC × reembolso proporcional:** parecer jurídico pendente; a regra está no backend atrás de `catalog_v2_refund_enabled`.
- **Refund `pending`:** responde 409 e exige conciliação manual; não há retry automático.
- **Checkout Pro em 3x:** `installments_max=3` não trava a escolha; conciliar a parcela efetivamente paga.
- **Receita diferida do passe:** P1 reconhece só 1/3 na ativação; faltam períodos 2 e 3 e a entrega dos ciclos seguintes.
- **Fiscal:** NFS-e e base de cálculo do catálogo v2 pendentes.
- **Consumo:** app entregue (PR #122); o painel ainda não consome receita diferida/reembolso.
- **Validação caótica no S8 (29/11/2026):** reembolso de assinatura no estado
  expirado e reembolso do passe ponta a ponta **validados**; fonte a 130%
  **validada em home/perfil**; offline **não conclusivo** (o app usa cache);
  rotação de tela **não se aplica** (app em retrato); fallback legado validado
  por API (404 + 7 SKUs), com a navegação pelo app **não concluída**.
- **Pendente do S8:** testar offline sem cache/na primeira abertura, concluir a
  navegação do fallback legado, validar fonte a 130% nas demais telas e fazer o
  painel consumir receita diferida/reembolso.
- **Rollout:** `catalog_v2_enabled` segue falsa por padrão; definir ambiente e critério para ligar.

## Passe de Elite (2026-12-08)

- **Backend `IMPLEMENTED`:** entitlement unificado em `backend/app/modules/passes/service.py:307` (`PassEntitlement`) e `:322` (`active_pass_entitlement`); contrato `GET /me/season-pass` em `backend/app/api/v1/season_pass.py:98`; flag `JOGA_SEASON_PASS_PURCHASE_ENABLED` (padrão `false`) em `backend/app/core/config.py:326`; concessão administrativa em `backend/app/api/v1/admin.py:994`; migração `f4a5b6c7d8e9_season_pass_elite.py`.
- **App em andamento:** consome o catálogo v2 (`/me/catalog/season-passes`, `mobile/src/api/client.ts:910`), mas ainda não lê `GET /me/season-pass`. Demo **sem deploy**.

## Backlog de dados financeiros (2026-12-07)

Especificação canônica: `docs/ESPECIFICACAO_DADOS_FINANCEIROS.md`. O extrato
`finance_events` e `GET /api/v1/admin/finance/events` já estão implementados; o
restante segue a ordem abaixo, em que **1 é a prioridade de execução**.

| # | Item | Pendência |
|---:|---|---|
| **1** | `payment_fees` | **Pendente.** Campos `payment_id`, `method`, `installments`, `psp_fee_cents`, `psp_fee_rate_bps`, `net_amount_cents`, `settlement_date` e `fee_source`; extrair do Mercado Pago `fee_details`, `net_received_amount` e `money_release_date`; simulador determinístico; `payment.approved` passa a levar `method`, `installments`, `psp_fee_cents`, `net_amount_cents`, `settlement_date` e `fee_source`. |
| 2 | `chargebacks` | **Pendente.** Campos `payment_id`, `opened_at`, `reason_code`, `amount_cents`, `outcome`, `evidence_ref` e `decided_at`; eventos `chargeback.opened` e `chargeback.decided`. |
| 3 | Metadata v1 | **Pendente.** Schema versionado por `event_type` (`schema_version`), com chaves obrigatórias por evento. |
| 4 | Eventos faltantes | **Pendente.** Emitir `pass.renewed`, `chargeback.*`, `xp.capped` e `season.closed`. |
| 5 | Papel `finance_read`/serviço | **Pendente.** Leitura financeira separada do platform admin e credencial de serviço para exportação, sem escrita. |
| 6 | Cursor | **Pendente.** Paginação por `after_id`/`before_id`, sem depender de `offset`. |
| 7 | CSV mensal imutável | **Pendente.** Fechamento mensal imutável; **não há CSV diário**. |
| 8 | Critério de aceite | **Pendente.** `receita − psp_fee − custo de quadra − reembolsos − chargebacks = ledger`, conferido no fechamento. |
| 9 | Privacidade e retenção | **Pendente.** Nos eventos financeiros, só `user_id`; 5 anos para pagamento/fiscal; 2 temporadas para ticket/XP; nunca e-mail, CPF, telefone, nome ou chat. |

**Lacunas de modelo ainda abertas:** reembolso parcial; `kind = 'plan'`; origem
do lote (`season_id`, `track`, `track_level`, `claim_id`, `unit_cost_cents`);
`season_rules` (`daily_xp_cap`, `free_tickets_enabled`,
`pass_track_window_days`, `free_track_window_days`, `ticket_cost_cents`,
`tax_rate_bps`); `xp_daily`; `finance_monthly`; e `season.closed` com os
agregados do fechamento.

## Dívidas técnicas conhecidas

- `MercadoPagoAdapter` usa credenciais do ambiente; testes continuam em simulador. Validação com credenciais reais pendente (MP-03).
- O webhook real depende de URL pública/túnel e segredo configurado no painel.
- O Mercado Pago (Orders API) é o PSP do protótipo com jogadores reais; Inter/Pagar.me ficam para o futuro (ADR 0048).
- O e-mail do pagador é obrigatório na Orders API; MP-04 adiciona e-mail ao usuário e remove o e-mail global fixo.
- O repasse ao fornecedor é um lançamento simulado no ledger; não há transferência real.
- O worker de reservas reembolsa com o adaptador configurado; se o PSP real falhar, a operação precisa de retry e conciliação.
- A interface financeira já exibe extrato, comissão, prazo e NFS-e placeholder; ainda faltam comprovante real (`bank:<e2e_id>` + PDF), NFS-e operacional, exportação e o fluxo real de MED/chargeback.
- `JOGA_RELEASE_DELAY_HOURS=2` é a regra da ADR 0040 (repasse em `starts_at + 2h`); a janela de contestação é de **72 h persistidas** em snapshot.
- A decisão de contestação financeira está disponível por endpoint (`financial:manage` + `JOGA_REVIEW_OPERATORS`) e por CLI. O fornecedor não decide a própria contestação; a moderação financeira definitiva continua em aberto.
- Marcar divergência de ledger como `FAILED` é uma salvaguarda técnica; o procedimento oficial de divergência não está definido.
- A implementação da ADR 0038 foi revertida. As fatias 1–6 da ADR 0039 têm fila, chamada automática, T4/T5, cancelamento individual, expiração, atribuição/pagamento, vaga paga em no-show, presença T6–T9, coordenadas obrigatórias e recomendação de formação. O Trust Factor interno está na ADR 0041; falta a UI de presença/suporte.
- **Decisão de 17/11/2026:** antes do cutoff, devolução integral e sem repasse; depois do cutoff/no-show, sem devolução, quadra integral e repasse; quadra que cancela devolve tudo e não recebe; disputa aberta congela o repasse. O desistente antes do cutoff também recebe. Não existe reembolso parcial.
- `cancellation_policy` ainda usa `full_refund_until_confirmed`/`policy_version="v1"`; a oferta e os termos precisam refletir a matriz consolidada.
- T6–T9 (presença/check-in), a atribuição/pagamento do substituto e a recomendação de formação estão implementados no backend; falta a UI mobile.
- O repasse ao fornecedor está definido na ADR 0040 (`starts_at + 2h`); a conciliação/repasse real com PSP continua pendente.

## Achados da auditoria de 16/11/2026

Itens descobertos na auditoria integral e ainda não implementados. São bloqueantes para 14E/14B/15 e para o piloto.

| Item | Severidade | Evidência | Ação |
|---|---|---|---|
| Ledger de dupla entrada não integrado | P0 | `LedgerService` só era usado em testes | **Corrigido nas Etapas 6/7/6b**: fluxos cobertos lançam na mesma transação e a leitura valida caixa + tickets |
| Taxa calculada e não aplicada | P0 | `compute_fee_cents` sem chamador; reserva divide `price_cents` | **Corrigido (14E.1)**: reserva persiste as duas linhas desde `m7d8e9f0a1b2` |
| T3 expirado não devolve ingressos | P0 | `bookings/service.py` | **Corrigido (onda 1)**: `expire_due` devolve ingressos; teste `test_t3_expiry_returns_tickets` |
| Pix pago + quitação por ingressos | P0 | `bookings/service.py` | **Corrigido (onda 1)**: vaga paga por Pix não consome ingresso; teste `test_pix_paid_seat_cannot_be_settled_with_tickets` |
| Reembolso não reverte repasse | P0 | `payments/service.py`; `REVERSED` sem uso | **Corrigido (onda 1)**: `refund_booking` marca release como `REVERSED`; teste `test_refund_reverses_venue_release` |
| Reembolso parcial impossível | P1 | unique por pagamento e valor integral | **Não existe por decisão de 17/11/2026**; o schema `PARTIAL` fica sem uso e pode ser removido depois. Não implementar fluxo parcial |
| Reembolso de compra não revoga crédito | P1 | `purchase.apply_status` ignorava `REFUNDED` | **Corrigido (onda 1)**: revoga crédito/assinatura; testes de pacote e passe |
| Estorno em `processing` marcado como falha/refunded | P0 | `payments/service.py` | **Corrigido (onda 1)**: fica `PENDING`, sem marcar jogador como `REFUNDED`; teste `test_refund_processing_does_not_mark_refunded` |
| Compra de pacote sem idempotência de requisição | P1 | `api/v1/tickets.py` | **Corrigido (onda 1)**: pendência única por jogador/pacote e teste de concorrência PostgreSQL |
| `EXPIRED` viola constraint de participante | P1 | `bookings/service.py` vs. model | **Corrigido (onda 1)**: constraint inclui `EXPIRED`/`CANCELLED`; teste de modelo |
| Webhook sem hash/rollback parcial | P0 | `payments/service.py`, `api/v1/payments.py` | **Corrigido (onda 1)**: hash do payload, conflito 409 e rollback antes de marcar falha; testes próprios |
| Migração `a6b7` e `env.py` com risco | P0 | nomes de constraint divergentes; imports ausentes | S0 |
| CI vermelha e teste com data fixa | P0 | 524/2/29; `ruff format` falha; `test_trust` | S0 |
| Payer da reserva errado no app | P1 | `venues.tsx:2075-2078` | Correção mobile |
| Retry de checkout no-op | P1 | `wallet.tsx:638,699-704` | Correção mobile |
| Documentação normativa desatualizada | P0 | técnica/DATA_MODEL/README/GOALS/RUNBOOK | Revisão 16/11 |

## Pendências da credencial de e-mail no beta (ADR 0050)

| Pendência | Fase | Estado/ação |
|---|---|---|
| Domínio próprio, SPF/DKIM/DMARC | Lançamento | Beta usa remetente verificado no Brevo; reputação de domínio pendente |
| E-mail descartável | Beta contínuo | Lista embutida + `JOGA_EMAIL_DISPOSABLE_DOMAINS`; sem serviço pago |
| Recuperação sem telefone | Beta | Mesmo código de e-mail + passkey; suporte manual documentado no RUNBOOK |
| Alerta de novo dispositivo/sessão | 10/19 | **Implementado** para login por e-mail com `device_name` novo e passkey criada; suspensão/exclusão ainda não disparam |
| Alerta de segurança em suspensão/exclusão | 17/19 | Template `security_alert` pronto; gatilho de suspensão/exclusão ainda não envia |
| Rotina de limpeza da Outbox de e-mail | Operação | **Workflow diário** em `.github/workflows/email-cleanup.yml`; confirmar secrets e retenção |
| Limite por IP em CGNAT | Beta | Limite por endereço (`5/h`) separado do IP (`50/h`, `20` cadastros/dia) para não bloquear testadores na mesma rede; evoluir para limite por dispositivo/id de instalação |
| Renomear `phone_challenges`/`phone_hash` | Futuro | Nome histórico mantido para não quebrar dados; renomear para desafio/sujeito quando houver janela de migração |
| Monitoramento de bounce e cota | Operação | Alerta em 80% e bloqueio em 100% via evento `email.budget_*`; falta painel/alerta externo |
| `users.email` legado | 14E/19 | Continua como e-mail do pagador, sem autoridade de login; unificar ou aposentar exige migração |
| UI mobile de e-mail | Mobile | Implementada: código, cadastro, login, reset, troca de senha e troca de e-mail |
| UI web de e-mail | Web | Implementada: login/cadastro por e-mail, reset e troca de senha no painel |
| Provedor real e cota | Operação | Brevo free (300/dia) escolhido; Resend alternativa com domínio verificado |
| Passkey iOS | 1/10 | Continua pendente de build iOS; e-mail não depende de passkey |
| Marcação de senha comprometida | 17/19 | Coluna `user_passwords.compromised_at` existe; falta fluxo para marcá-la e forçar reset |
| Recalibrar Argon2id | 19B | Parâmetros atuais (64 MiB, 3 iterações, p=4) serão medidos com carga real |
| MFA/passkey obrigatória | 19B | Passkey é preferencial, não obrigatória no beta |


## Autenticação social (Google e Apple) — fase final

Decisão do dono em 30/11/2026. **Não é agora.**

- **Decisão:** no final do projeto, o app deve ter **entrar/cadastrar com Google e com Apple**, com botões na tela de login e na de cadastro.
- **Até lá:** o método é **e-mail** (senha/OTP como hoje). Google e Apple **não substituem o OTP**; convivem com ele.
- **Quando entra:** só **perto do final**, depois das fases de produto/UI e **antes da publicação**. Não há data; a referência é "fase final".
- **Pré-requisitos a providenciar na hora:**
  - Google: projeto/consentimento OAuth, client IDs Android/iOS/Web, SHA-1 de debug e release, política de privacidade.
  - Apple: Apple Developer + Sign in with Apple (Service ID/bundle).
  - Backend: validação de token por **JWKS** e vínculo por **`sub`** (nunca só por e-mail).
  - App: tela de vínculo para conta existente.
  - Governança: auditoria/desvínculo e **ADR de autenticação**.
- **Fora de escopo agora:** implementação, migration, botões e dependências nativas.

## Lobby fechado e fim da reserva avulsa (ADR 0081)

Decisão de produto de 29/11/2026: a reserva avulsa de quadra é removida e a quadra só existe em lobby fechado, que pula o matchmaking. **Fase 1 do backend implementada e mergeada** (PR #126): criar/entrar/buscar/sair/cancelar, gate do passe, saldo mínimo sem consumir e quadra privada exigindo saldo na criação (ADR 0081 §10). **Fases 2A (enquete, PR #129), 2B1 (quadra/reserva, PR #132) e 2B2 (rateio/kick, PR #133) mergeadas no `main`**; a **2B3** (lobby aberto à fila casual) está **nesta branch/PR**. O **app mobile consome lista, criação, detalhe, entrada `AUTO`, pedidos/aprovação/recusa `APPROVAL`, card na fila casual e PATCH do modo pelo dono no PR #140**; faltam enquete, pagamento/rateio, kick e compra de pacote, e o **painel web não consome** nada de lobby. A correção do consumo de tickets da 2B2 continua **pendente** (tabela abaixo). A criação gratuita de lobby fechado e as chaves de lobby da **ADR 0082** estão **IMPLEMENTED** no backend (verificado em 42aa29e: `backend/app/modules/lobby_keys/` e `backend/app/modules/closed_lobbies/service.py`); a criação `CLOSED` é grátis e `AUTO`/`APPROVAL` reserva 1 chave. Faltam validação ponta a ponta no demo/deploy, a tela de indicação e o consumo pelo painel. A cota solidária em lobby fechado da **ADR 0083** está **IMPLEMENTED** no backend (verificado em 42aa29e: `backend/app/modules/closed_lobbies/share_offers.py`, `backend/app/modules/closed_lobbies/models.py:240` e `backend/app/api/v1/closed_lobbies.py:1461`); faltam o app/painel consumirem e a validação ponta a ponta no demo/deploy.

| Pendência | Gravidade | Próximo passo |
|---|---|---|
| Momento do hold/reserva de tickets entre a entrada e a confirmação da quadra, e o que ocorre se o saldo cair nesse intervalo | P0 | Produto + backend (ADR 0056/0049) |
| Quem não paga a parte na confirmação: o lobby pede que compre outro pacote e, se recusar, remove (kick) e libera a vaga (decidido). Falta definir se o lobby espera substituto ou cancela a quadra com a vaga aberta, e o efeito no rateio | P0 | Produto + ADR 0039 |
| Consumo de tickets na fase 2B2: hoje o `settle` debita a parte de cada participante assim que ela é paga, antes de a quadra estar 100% confirmada e paga. A regra do dono é consumir somente com todos confirmados e pagos, com o substituto cobrindo a vaga descoberta | P0 | Produto + backend (ADR 0039/0049) |
| Definição de “menor quadra possível” por formato (piso de faixa e versionamento com a tabela 2D) | P0 | Produto + tabela 2D |
| Implementação do lobby fechado no app e no painel (consumo das fases 1, 2A–2B2 e 2B3): o app entrega lista, criação, detalhe, entrada `AUTO`, pedidos/aprovação/recusa `APPROVAL`, card na fila casual e PATCH do modo pelo dono no PR #140; faltam enquete de quadra, pagamento/rateio, kick, compra de pacote e todo o painel | P0 | App + painel + backend |
| Chaves de lobby (ADR 0082): backend **IMPLEMENTED** — `lobby_keys`/`lobby_key_events`, `GET /me/lobby-keys`, grant/hold/consume/release/expire, concessão pelo passe e criação `CLOSED` grátis com `AUTO`/`APPROVAL` a 1 chave (verificado em 42aa29e: `backend/app/modules/lobby_keys/service.py:58`, `backend/app/api/v1/lobby_keys.py:72`, `backend/app/modules/season/service.py:463`, `backend/app/modules/closed_lobbies/service.py:507`); app com carteira/saldo e custo de 1 chave na criação (`mobile/src/screens/keys.tsx`, `mobile/src/screens/core.tsx`); faltam validação ponta a ponta no demo/deploy, a tela de indicação (contrato `docs/product/INDICACAO_POR_CODIGO.md`, crédito na primeira partida) e o consumo pelo painel | P0 | App + painel + operação |
| Indicação por código: contrato em [`docs/product/INDICACAO_POR_CODIGO.md`](product/INDICACAO_POR_CODIGO.md) — **PLANNED_CONFIRMED**; código digitável no cadastro (sem SMS/telefone), +1 chave para quem indica e +1 para quem entra, creditadas na primeira partida realizada do convidado; backend/app **PLANNED** | P0 | Produto + backend + app |
| Cota solidária em lobby fechado (ADR 0083): backend **IMPLEMENTED** — `closed_lobby_share_offers`, ofertas/recálculo em passos de 5%, desconto proporcional no rateio e API (verificado em 42aa29e: `backend/app/modules/closed_lobbies/models.py:240`, `backend/app/modules/closed_lobbies/share_offers.py:70`, `backend/app/api/v1/closed_lobbies.py:1461`; testes `backend/tests/test_closed_lobby_share_offers.py`, `..._api.py` e `..._migration.py`); faltam o app e o painel consumirem, o badge e a validação ponta a ponta no demo/deploy | P1 | App + painel + operação |
| Filtro de distância e busca textual na descoberta de lobbies (a §2.8 pede distância; a fase 1 só filtra por esporte/formato, tipo de quadra, nível e horário) | P1 | App + backend |
| Corrigir a fase 1 para não exigir piso de tickets ao entrar em lobby de quadra pública, como dizem a §2.4/§2.9, ou emendar a ADR | P1 | Backend |
| Remoção efetiva da reserva avulsa: desativar endpoints no servidor, remover telas e a aba “Explorar”, preservando reservas históricas e recibos | P0 | Backend + app + painel |
| Feriados, fechamentos e a janela de 10 minutos da enquete na confirmação e no cutoff | P1 | Produto + operação |
| Fórmula da evolução do rateio de 50% (“prevalece o valor individual”) | P1 | Produto |
| Comunicação da criação gratuita para grupo fechado e da chave de lobby para abrir à fila (ADR 0082), substituindo a mensagem de passe obrigatório | P1 | Produto |


## Tags de quatro caracteres (ADR 0087)

- **IMPLEMENTED:** usuários e clãs com `#` + 4 hexadecimais maiúsculos, gerados pelo
  servidor (`backend/app/modules/identity/tags.py:19`, `TAG_HEX = 4`); clã em
  `backend/app/modules/clans/service.py:50`, sem digitação e sem alteração na edição.
- **IMPLEMENTED:** busca por `nome#tag`/`#tag` (`mobile/src/screens/social.tsx:1254`) e
  migração/backfill em `backend/migrations/versions/a9b8c7d6e5f4_tags_4_hex.py`, com
  testes `test_tags_4_migration.py` e `test_user_identity_tag.py`.

## Analytics de produto (2026-12-08)

Contrato em [`docs/architecture/ANALYTICS.md`](architecture/ANALYTICS.md) e decisão na
[ADR 0089](ADR/0089-analytics-outbox.md). **PLANNED_CONFIRMED.**

- `analytics_outbox` e worker em implementação na lane de backend; no `main` (`07d1182`)
  ainda não existem.
- `queue_entries.closed_at` + `close_reason` aprovados em 08/12 para auditar
  cancelados/expirados; migração depois de `e3f4a5b6c7d8`.
- P0: 9 eventos de servidor por entrada; sem PII; PostHog nunca é fonte de receita.

## Web editorial Wave-01 (2026-12-08)

Handoff em [`docs/development/HANDOFF_EDITORIAL_WEB.md`](development/HANDOFF_EDITORIAL_WEB.md).

- **PR-01/02/03 feitos:** handoff (PR #166), tokens semânticos (PR #168) e shell/nav já na `main`.
- **Seguem:** PR-04 (login) e PR-05–12 (organizações, painel, admin e moderação/configurações).
- **W2/W4 abertos:** mídia do login (duas imagens por CSS) e cores semânticas
  (`--success`/`--warning`/`--danger`).

## Regra de avanço

- Não iniciar 14B, 15 ou 19 antes da 14E e dos pareceres da ADR 0049.
- Não iniciar 18 antes da 15 e da 19A.
- A 14E pode avançar sobre o ledger simulado, sem prometer dinheiro real.
- Fases 16–18 exigem autorização específica e registro em `PLANS.md`.
- Qualquer mudança de dinheiro real, custódia, KYC, NFS-e ou retenção exige ADR e revisão jurídica.
- O próximo passo autorizado é a estabilização do repositório, seguida da 14E.
