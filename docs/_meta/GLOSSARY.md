---
title: Glossário
status: IMPLEMENTED
domain: meta
verified_against: 23a5dcc
verified_at: 2026-12-05
code_paths: []
adr_refs: []
supersedes: []
---

# Glossário

| Termo | Definição | Onde |
|---|---|---|
| **MMR** | Rating de habilidade por modalidade/formato; Glicko-2 adaptado, histórico append-only. Nunca exposto bruto. | `backend/app/modules/ratings/`, ADR 0025 |
| **Trust Factor** | Sinal de confiabilidade separado do MMR; score oculto, eventos e restrição. | `backend/app/modules/ratings/trust.py`, ADR 0041 |
| **OTP** | Código temporário de uso único para verificar telefone; limitado e nunca logado. | `backend/app/modules/identity/otp.py` |
| **Passkey** | Credencial WebAuthn; método preferencial de login. | `backend/app/modules/identity/passkeys.py` |
| **PSP** | Payment Service Provider (ex.: Mercado Pago). Não é processador próprio. | `backend/app/modules/payments/` |
| **Split** | Divisão automática de pagamento entre recebedores; **não** usado no modelo atual. | ADR 0049 |
| **Custódia B** | O JOGA centraliza o recebimento e repassa ao fornecedor; modelo do protótipo. | ADR 0049 |
| **Custódia C** | Conta vinculada/escrow no PSP; decisão comercial futura, não contratada. | ADR 0049 |
| **NFS-e** | Nota Fiscal de Serviço eletrônica; hoje só intenção/placeholder. | `backend/app/modules/fiscal/` |
| **Ledger** | Registro contábil de dupla entrada em reais; fonte da verdade financeira. | `backend/app/modules/ledger/` |
| **Passe** | Assinatura com franquia mensal não acumulável; não é saldo em reais. | `backend/app/modules/passes/` |
| **Ticket** | Unidade de exibição/consumo 1:1 da tabela 2D; não é unidade contábil. | `backend/app/modules/tickets/`, ADR 0049 |
| **Outbox** | Fila transacional de eventos; garante que o fato e o evento nasçam juntos. | `backend/app/modules/outbox/` |
| **T1/T2/T3** | Timers da reserva: participação, resposta da quadra e confirmação/acesso. | `backend/app/modules/bookings/`, ADR 0033 |
| **Hold** | Bloqueio temporário do espaço durante a reserva. | `backend/app/modules/bookings/` |
| **Pack** | Pacote de tickets comprado em reais. | `backend/app/modules/payments/`, 14D |
| **Temporada** | Ciclo trimestral com XP, trilha, missões e troféus. | `backend/app/modules/season/` |
| **Clã** | Grupo de até 30 membros com papéis, chat e troféus. | `backend/app/modules/clans/` |
| **Trust & Safety** | Moderação de denúncias, medidas reversíveis e apelação. | `backend/app/modules/moderation/` |
| **Quadra pública** | Espaço gratuito, sem repasse; `payout_ready=False`. | ADR 0055 |
| **MCP** | Model Context Protocol; não usado no runtime do JOGA. | — |
