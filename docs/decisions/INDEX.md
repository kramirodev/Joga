---
title: Índice de decisões (ADRs)
status: IMPLEMENTED
domain: decisions
verified_against: 23a5dcc
verified_at: 2026-12-10
code_paths: []
adr_refs: []
supersedes: []
---

# Índice de decisões (ADRs)

Gerado por `scripts/knowledge/build_adr_index.py`. 92 ADRs, um por linha.
ADRs sem front-matter (padrão da main) entram pelo H1 e recebem o
`decision_status` da triagem semântica do script, sem reescrever o arquivo.
`decision_status`: ACTIVE · SUPERSEDED · COMMITMENT. `superseded_by` só existe
quando a substituição é total e comprovada.

| ADR | Título | decision_status | superseded_by | Local | Nota |
|---|---|---|---|---|---|
| 0001 | Governança do roadmap | **ACTIVE** | — | `docs/ADR/0001-repositorio-v2-e-roadmap.md` | governança/PLANS vigente; branding/repo iniciais→0004/0005 |
| 0002 | Nome do produto e repositório vinculado | **SUPERSEDED** | ADR-0004, ADR-0005 | `docs/ADR/0002-nome-joga-e-repositorio-vinculado.md` | substituído por ADR-0004, ADR-0005 |
| 0003 | Independência entre projetos | **ACTIVE** | — | `docs/ADR/0003-independencia-entre-projetos.md` | independência vigente; branding/repo→0004/0005 |
| 0004 | Nome do produto: JOGA | **ACTIVE** | — | `docs/ADR/0004-nome-do-produto-joga.md` | nome JOGA vigente; repositório→0005 |
| 0005 | Repositório de destino JOGA | **ACTIVE** | — | `docs/ADR/0005-repositorio-joga.md` | decisão vigente |
| 0006 | Resultados preliminares da prova mobile/nativa | **SUPERSEDED** | ADR-0009 | `docs/ADR/0006-resultados-preliminares-da-prova-mobile.md` | substituído por ADR-0009 |
| 0007 | Hierarquia documental e extensão do roadmap | **ACTIVE** | — | `docs/ADR/0007-hierarquia-documental-e-roadmap.md` | hierarquia vigente; fases 11–19→0022/PLANS |
| 0008 | Desempate de resultados em 50% e análise de confiabilidade | **ACTIVE** | — | `docs/ADR/0008-desempate-resultados-confiabilidade.md` | decisão vigente |
| 0009 | Estratégia React Native: Expo development build × React Native CLI | **ACTIVE** | — | `docs/ADR/0009-estrategia-react-native-expo-vs-cli.md` | decisão vigente |
| 0010 | Início da Fase 2 com pendências externas da Fase 1 | **ACTIVE** | — | `docs/ADR/0010-inicio-fase-2-com-pendencias-da-fase-1.md` | decisão vigente |
| 0011 | Módulo nativo local para a prova de passkey (Credential Manager) | **ACTIVE** | — | `docs/ADR/0011-prova-passkey-credential-manager.md` | decisão vigente |
| 0012 | Início da Fase 3 com a pendência iOS da Fase 1 | **ACTIVE** | — | `docs/ADR/0012-inicio-fase-3-com-pendencia-ios.md` | decisão vigente |
| 0013 | Sessões e tokens da Fase 3 | **ACTIVE** | — | `docs/ADR/0013-sessoes-e-tokens.md` | sessões vigentes; prazos→0058/0059 |
| 0014 | Verificação WebAuthn no backend | **ACTIVE** | — | `docs/ADR/0014-webauthn-no-backend.md` | decisão vigente |
| 0015 | Recibo de verificação de telefone | **ACTIVE** | — | `docs/ADR/0015-recibo-de-verificacao-de-telefone.md` | decisão vigente |
| 0016 | Troca de telefone autenticada | **ACTIVE** | — | `docs/ADR/0016-troca-de-telefone.md` | decisão vigente |
| 0017 | Encerramento da Fase 3 com o bloqueio iOS aceito | **ACTIVE** | — | `docs/ADR/0017-encerramento-fase-3-com-ios-aceito.md` | decisão vigente |
| 0018 | Início da Fase 4 com a pendência iOS da Fase 1 | **ACTIVE** | — | `docs/ADR/0018-inicio-fase-4-com-pendencia-ios.md` | decisão vigente |
| 0019 | Catálogo, perfil e região da Fase 4 | **ACTIVE** | — | `docs/ADR/0019-catalogo-perfil-e-regiao-fase-4.md` | decisão vigente |
| 0020 | Fase 5: fila casual, formação transacional e política de balanceamento | **ACTIVE** | — | `docs/ADR/0020-fase-5-fila-casual-e-formacao.md` | decisão vigente |
| 0021 | Política de precificação e fluxo financeiro das reservas | **ACTIVE** | — | `docs/ADR/0021-politica-de-precificacao-e-fluxo-financeiro.md` | fórmula/elegibilidade vigentes; crédito→0042/0049 |
| 0022 | Remoção do marketplace de produtos do escopo inicial | **ACTIVE** | — | `docs/ADR/0022-remocao-do-marketplace-de-produtos-do-escopo.md` | decisão vigente |
| 0023 | Fase 7: resultados, disputas, capitão provisório e evidências | **ACTIVE** | — | `docs/ADR/0023-fase-7-resultados-e-disputas.md` | decisão vigente |
| 0024 | Retenção provisória dos dados de resultado da Fase 7 | **ACTIVE** | — | `docs/ADR/0024-retencao-provisoria-resultados.md` | decisão vigente |
| 0025 | Sistema competitivo: Glicko-2 adaptado, ranking e Trust Factor | **ACTIVE** | — | `docs/ADR/0025-sistema-competitivo-mmr-e-rankings.md` | decisão vigente |
| 0026 | Comunicação em tempo real, Outbox, amigos e convites | **ACTIVE** | — | `docs/ADR/0026-comunicacao-tempo-real-e-amigos.md` | Outbox/chat vigentes; item 11→0069 |
| 0027 | Retenção provisória de comunicação e Outbox | **ACTIVE** | — | `docs/ADR/0027-retencao-provisoria-comunicacao.md` | decisão vigente |
| 0028 | Framework do painel web JOGA y GESTÃO | **ACTIVE** | — | `docs/ADR/0028-framework-do-painel-web.md` | decisão vigente |
| 0029 | Sem fotos de pessoas: identidade por ícones e mídia restrita a quadras | **ACTIVE** | — | `docs/ADR/0029-sem-fotos-de-pessoas-e-avatares-gerados.md` | proibição vigente; 0073 é exceção temporária |
| 0030 | Kit da partida e responsabilidade por equipamento | **COMMITMENT** | — | `docs/ADR/0030-kit-da-partida-e-equipamento.md` | kit da partida aprovado; entidades/UI não implementadas |
| 0031 | Armazenamento e revisão de fotos de quadra na Fase 12A | **ACTIVE** | — | `docs/ADR/0031-armazenamento-e-revisao-de-fotos-de-quadra.md` | decisão vigente |
| 0032 | Vínculo entre perfil comercial e local descoberto | **ACTIVE** | — | `docs/ADR/0032-vinculo-perfil-comercial-local-descoberto.md` | decisão vigente |
| 0033 | Reservas e temporizadores na Fase 13A | **ACTIVE** | — | `docs/ADR/0033-reservas-e-temporizadores-13a.md` | decisão vigente |
| 0034 | Mercado Pago no protótipo e beta fechado | **ACTIVE** | — | `docs/ADR/0034-mercado-pago-no-prototipo-e-beta.md` | MP/protótipo vigente; sandbox/PSP produção→0048 |
| 0035 | Orders API, webhook e ledger na Fase 14A | **ACTIVE** | — | `docs/ADR/0035-orders-api-webhook-e-ledger-14a.md` | 14A/avulsa vigente; e-mail→0048; ingresso→0042 |
| 0036 | Hipótese de provisão de fraude baseada no Trust Factor | **ACTIVE** | — | `docs/ADR/0036-hipotese-provisao-fraude-trust-factor.md` | decisão vigente |
| 0037 | Reembolsos e conciliação no beta com PSP simulado | **ACTIVE** | — | `docs/ADR/0037-reembolsos-e-conciliacao-beta.md` | reembolsos beta vigentes; pós-confirmação→0039 |
| 0038 | Desistência após confirmação e ausência de jogadores | **SUPERSEDED** | ADR-0039 | `docs/ADR/0038-desistencia-apos-confirmacao-e-ausencias.md` | substituído por ADR-0039 |
| 0039 | Política consolidada de cancelamento, substituição, presença e ausência | **ACTIVE** | — | `docs/ADR/0039-politica-consolidada-cancelamento-substituicao-ausencia.md` | decisão vigente |
| 0040 | Repasse à quadra no horário da partida | **ACTIVE** | — | `docs/ADR/0040-repasse-no-horario-da-partida.md` | repasse privado vigente; pública sem repasse→0052/0055 |
| 0041 | Trust Factor: eventos, recuperação e restrição ranqueada | **ACTIVE** | — | `docs/ADR/0041-trust-factor-eventos-e-restricao.md` | decisão vigente |
| 0042 | Ingresso JOGA, tabela 2D e natureza da intermediação | **ACTIVE** | — | `docs/ADR/0042-ingresso-joga-e-natureza-da-intermediacao.md` | 2D/intermediação vigentes; conta/preço→0049; catálogo→0094 |
| 0043 | Temporada trimestral, passe, trilha e customização | **ACTIVE** | — | `docs/ADR/0043-temporada-trimestral-passe-e-customizacao.md` | temporada/trilha vigentes; §2→0094; preço→0049 |
| 0044 | Clãs e troféus no escopo do MVP | **ACTIVE** | — | `docs/ADR/0044-clans-e-trofeus-no-mvp.md` | decisão vigente |
| 0045 | Estatísticas, leitura competitiva e inteligência de rede | **ACTIVE** | — | `docs/ADR/0045-estatisticas-leitura-competitiva-e-inteligencia-de-rede.md` | decisão vigente |
| 0046 | Clãs no MVP: entrada, troféus e moderação mínima | **ACTIVE** | — | `docs/ADR/0046-clas-mvp-entrada-trofeus-e-moderacao.md` | decisão vigente |
| 0047 | Painel de moderação separado e identidade de operador | **ACTIVE** | — | `docs/ADR/0047-painel-moderacao-e-operadores.md` | decisão vigente |
| 0048 | Mercado Pago como PSP do protótipo com jogadores reais | **ACTIVE** | — | `docs/ADR/0048-mercado-pago-como-psp-do-prototipo.md` | MP real vigente; §5→0049 |
| 0049 | Modelo tributário do ingresso: intermediação em conta alheia | **ACTIVE** | — | `docs/ADR/0049-modelo-tributario-da-intermediacao.md` | decisão vigente |
| 0050 | Credencial de login por e-mail e senha no beta fechado | **ACTIVE** | — | `docs/ADR/0050-credencial-de-login-por-email-no-beta.md` | decisão vigente |
| 0051 | Versão mínima do app mobile e bloqueio 426 | **ACTIVE** | — | `docs/ADR/0051-versao-minima-do-app-mobile.md` | decisão vigente |
| 0052 | Destino financeiro da quadra pública | **ACTIVE** | — | `docs/ADR/0052-payout-quadra-publica.md` | recusa de repasse/payout_ready vigente; decisão A→0055 |
| 0053 | Modo demo sem PSP e sem dinheiro real | **ACTIVE** | — | `docs/ADR/0053-modo-demo-sem-psp.md` | decisão vigente |
| 0054 | Cache e rate limit do catálogo público | **ACTIVE** | — | `docs/ADR/0054-cache-e-rate-limit-do-catalogo-publico.md` | decisão vigente |
| 0055 | Quadra pública gratuita | **COMMITMENT** | — | `docs/ADR/0055-quadra-publica-gratuita.md` | quadra pública gratuita aprovada; design não implementado |
| 0056 | Enquete de escolha de quadra em lobby | **COMMITMENT** | — | `docs/ADR/0056-enquete-de-quadra-em-lobby.md` | enquete de quadra aprovada; nada implementado |
| 0057 | Fila com múltiplas entradas, substituição atômica e sorteio | **ACTIVE** | — | `docs/ADR/0057-fila-multi-entrada.md` | fila vigente; nível do par→0064 |
| 0058 | Janela de tolerância na rotação do refresh | **ACTIVE** | — | `docs/ADR/0058-janela-de-tolerancia-na-rotacao-do-refresh.md` | decisão vigente |
| 0059 | Duração da sessão no app mobile | **ACTIVE** | — | `docs/ADR/0059-duracao-da-sessao-mobile.md` | decisão vigente |
| 0060 | Tag canônica de clã e filtros de descoberta | **ACTIVE** | — | `docs/ADR/0060-tag-canonica-e-descoberta-de-clas.md` | decisão vigente |
| 0061 | Edição de clã e convites diretos para amigos | **ACTIVE** | — | `docs/ADR/0061-edicao-de-cla-e-convites.md` | decisão vigente |
| 0062 | Verificação de CNPJ e vínculo automático do responsável | **ACTIVE** | — | `docs/ADR/0062-verificacao-de-cnpj-e-vinculo.md` | decisão vigente |
| 0063 | Moderação de quadras pela plataforma, sem exclusão | **ACTIVE** | — | `docs/ADR/0063-moderacao-de-quadras-pela-plataforma.md` | decisão vigente |
| 0064 | Perfil esportivo a partir da escolha da fila | **ACTIVE** | — | `docs/ADR/0064-perfil-esportivo-a-partir-da-fila.md` | decisão vigente |
| 0065 | CPF único por conta (hash com índice único) | **ACTIVE** | — | `docs/ADR/0065-cpf-unico-por-conta.md` | decisão vigente |
| 0066 | Administrador de plataforma implica moderação | **ACTIVE** | — | `docs/ADR/0066-admin-de-plataforma-implica-moderacao.md` | decisão vigente |
| 0067 | Filtros reais de discovery e preferência de quadra por item da fila | **ACTIVE** | — | `docs/ADR/0067-filtros-discovery-e-preferencia-quadra-por-item.md` | decisão vigente |
| 0068 | Cadeia de NFS-e: emissão, prazo, verificação e custo | **ACTIVE** | — | `docs/ADR/0068-nfse-emissao-prazo-verificacao-e-custo.md` | proposta em 2026-11-22; não aprovada (pareceres fiscal/jurídico pendentes) |
| 0069 | Ciclo completo de pedidos de amizade | **ACTIVE** | — | `docs/ADR/0069-ciclo-de-pedidos-de-amizade.md` | decisão vigente |
| 0070 | Pedido de entrada em clã: idempotência, rastreio e decisão | **ACTIVE** | — | `docs/ADR/0070-pedido-de-entrada-em-cla.md` | decisão vigente |
| 0071 | Identidade canônica: tag única e busca `nome#tag` | **ACTIVE** | — | `docs/ADR/0071-identidade-canonica-tag-e-busca.md` | decisão vigente |
| 0072 | Tipo de esporte e busca no catálogo | **ACTIVE** | — | `docs/ADR/0072-tipo-de-esporte-e-busca.md` | decisão vigente |
| 0073 | Importação temporária da foto do Instagram no beta fechado | **ACTIVE** | — | `docs/ADR/0073-importacao-temporaria-de-avatar-instagram.md` | decisão vigente |
| 0074 | Push via Expo Push Service e worker de notificações | **ACTIVE** | — | `docs/ADR/0074-push-expo-e-worker.md` | decisão vigente |
| 0075 | Endurecimento do schema `public` no Supabase (RLS, grants e Data API) | **ACTIVE** | — | `docs/ADR/0075-endurecimento-supabase-public-schema.md` | decisão vigente |
| 0078 | # 0078 — Observabilidade: logs operacionais, auditoria e retenção de IP | **ACTIVE** | — | `docs/ADR/0078-observabilidade-logs-auditoria-e-retencao-de-ip.md` | decisão vigente |
| 0079 | Catálogo mensal 20/40/70 e passe de temporada separado | **ACTIVE** | — | `docs/ADR/0079-catalogo-mensal-e-passe-de-temporada.md` | aprovada como direção; jurídico/fiscal pendentes; implementação faseada |
| 0080 | Catálogo v2 P1: checkout, ativação e reembolso proporcional | **ACTIVE** | — | `docs/ADR/0080-catalogo-v2-p1-checkout-e-reembolso.md` | P1 backend implementado atrás de flag; app/painel pendentes |
| 0081 | Fim da reserva avulsa e lobby fechado | **ACTIVE** | — | `docs/ADR/0081-fim-da-reserva-avulsa-e-lobby-fechado.md` | decisão vigente |
| 0082 | Chaves de lobby e criação gratuita de lobby fechado | **ACTIVE** | — | `docs/ADR/0082-chaves-de-lobby-e-criacao-gratuita-de-lobby-fechado.md` | decisão vigente |
| 0083 | Cota solidária em lobby fechado | **ACTIVE** | — | `docs/ADR/0083-cota-solidaria-em-lobby-fechado.md` | decisão vigente |
| 0084 | Honra pós-partida | **ACTIVE** | — | `docs/ADR/0084-honra-pos-partida.md` | decisão vigente |
| 0085 | Personalização: tema do app e card do perfil | **ACTIVE** | — | `docs/ADR/0085-personalizacao-tema-do-app-e-card-do-perfil.md` | decisão vigente |
| 0086 | Faixas de Trust no matchmaking | **ACTIVE** | — | `docs/ADR/0086-faixas-de-trust-no-matchmaking.md` | decisão vigente |
| 0087 | Tags de quatro caracteres | **ACTIVE** | — | `docs/ADR/0087-tags-de-quatro-caracteres.md` | decisão vigente |
| 0088 | Upload de foto de avatar com moderação automática e storage de objetos | **ACTIVE** | — | `docs/ADR/0088-upload-de-avatar-com-moderacao-automatica.md` | decisão vigente |
| 0089 | Analytics de produto com outbox transacional | **ACTIVE** | — | `docs/ADR/0089-analytics-outbox.md` | decisão vigente |
| 0090 | Índice de confiabilidade comercial da quadra (venue trust) | **ACTIVE** | — | `docs/ADR/0090-indice-de-confiabilidade-comercial-da-quadra.md` | decisão vigente |
| 0091 | LGPD do jogador e banimento anti-fuga | **ACTIVE** | — | `docs/ADR/0091-lgpd-apagar-exportar-e-banimento-anti-fuga.md` | decisão vigente |
| 0092 | Sistema de elos e OP (pontos de elo) | **ACTIVE** | — | `docs/ADR/0092-sistema-de-elos-e-op.md` | decisão vigente |
| 0093 | Temporada, trilha de recompensas e teto de XP | **ACTIVE** | — | `docs/ADR/0093-temporada-e-passe.md` | decisão vigente |
| 0094 | Assinatura mensal, trimestral e semestral com franquia expirável | **COMMITMENT** | — | `docs/ADR/0094-assinatura-com-franquia-mensal-expiravel.md` | assinatura com franquia aprovada; implementação pendente |

Resumo: **85 ACTIVE**, **3 SUPERSEDED**, **4 COMMITMENT** (total 92).

Regra: ADR, jurídico e financeiro nunca são deletados. Superados ganham
`superseded_by` e vão para `docs/decisions/archive/` quando o arquivo é
movido; nesta árvore os três superados ainda estão em `docs/ADR/`.
