# Changelog de decisões — dezembro/2026

Registro curto das decisões de produto de **06/12/2026**. Não é auditoria de código.

**Status:** `IMPLEMENTED` · `PARTIAL` · `PROPOSED` · `REVERSED`

- `IMPLEMENTED` / `PARTIAL`: confirmados no código atual.
- `PROPOSED`: decisão registrada; implementação não confirmada nesta rodada.
- `REVERSED`: decisão anterior revogada nesta data.

## Adicionado

| Item | Decisão | Status |
|---|---|---|
| Lobby fechado | Partida fechada como opção adicional; não substitui reserva avulsa nem “Explorar”. | PROPOSED |
| Enquete de quadra | Consulta aos participantes para escolher a quadra. | PROPOSED |
| Reserva da quadra | Fluxo de reserva de quadra no lobby. | PROPOSED |
| Rateio e kick | Divisão de custos e remoção de participante. | PROPOSED |
| Eventos financeiros | Registro de eventos financeiros do lobby. | PROPOSED |
| Story card 9:16 | Card vertical de compartilhamento. | PROPOSED |
| Login “Você é uma quadra?” | Entrada do painel para estabelecimentos. | PROPOSED |
| Reembolso com cotação | Cotação apresentada antes do consentimento do usuário. | PROPOSED |
| Campos de perfil | Nome, Sobrenome, Data de nascimento e Nickname no cadastro/perfil. | PROPOSED |

## Alterado

| Item | Decisão | Status |
|---|---|---|
| Catálogo | 3 planos mensais (20/40/70) + passe separado; assinatura 1x, passe até 3x, sem 6x. | PROPOSED |
| Prazo de reembolso | 7 dias úteis, em BRT. | PROPOSED |
| Local do reembolso | Configurações → Monetização → Requisições → Reembolso. | PROPOSED |
| Buscar partida | Sai o seletor de nível iniciante/intermediário/avançado. | PROPOSED |
| Fila | A preferência de quadra volta a fazer parte da fila. | PROPOSED |
| MMR inicial ranqueado | Volta a 1500. | IMPLEMENTED (default no backend) |
| MMR casual | Separado do ranqueado; partidas casuais não alteram o ranqueado. Modelo casual separado a confirmar. | PARTIAL |
| Passe | Quantidade de ingressos não é garantida; é recompensa. | PROPOSED |
| Consumo de tickets | Tickets ficam reservados/autorizados até 100% dos participantes estarem confirmados e pagos; nunca debitados antes. | PROPOSED |
| Privacidade do perfil | Nickname/tag é público; nome e sobrenome são privados (conta/legal). | PROPOSED |
| Idade | Data de nascimento no lugar de “idade”; idade derivada. Validação 18+ a confirmar. | PROPOSED |
| Analytics | PostHog Free; sem ferramenta paga, autocapture ou session replay; só `user_id`. | PROPOSED |

## Removido

| Item | Decisão | Status |
|---|---|---|
| Nível na Buscar partida | Seletor iniciante/intermediário/avançado sai da tela. | PROPOSED |
| “Por ingresso” no recibo | Texto removido do recibo. | PROPOSED |
| Promessa de ingressos do passe | Sem promessa/garantia de quantidade. | PROPOSED |
| CPF no cadastro | Cadastro não pede CPF. | PROPOSED |

## Revertido

| Item | Decisão | Status |
|---|---|---|
| Extinção da reserva avulsa e do “Explorar” | Revogada. Reserva avulsa e “Explorar” continuam; o lobby fechado é opção adicional. | REVERSED |
| Remoção da preferência de quadra da fila | Revogada. A preferência de quadra volta para a fila. | REVERSED |

## Pendente

| Item | Pendência | Status |
|---|---|---|
| PostHog | Criar conta e obter API key. | PROPOSED |
| Definições D5 | Métricas/definições ainda não confirmadas. | PROPOSED |
| Google/Apple | Auth social só na fase final; não substitui OTP. Sem OAuth por enquanto. | PROPOSED |
| Consumo de tickets | Implementação backend da regra de só debitar com 100% confirmados e pagos. | PROPOSED |
| UI de reserva | Restaurar a reserva avulsa/“Explorar” se algo foi escondido no redesign. | PROPOSED |
| Regra etária | Confirmar a regra de 18+. | PROPOSED |
