"""Erros do catálogo v2."""

from __future__ import annotations


class CatalogV2Error(Exception):
    """Erro base do catálogo v2."""


class CatalogV2Disabled(CatalogV2Error):
    """Flag ``catalog_v2_enabled`` desligada: operação não pode ser executada."""


class CatalogV2ProductNotFound(CatalogV2Error):
    """Produto inexistente, inativo ou de versão diferente."""


class CatalogV2PriceNotFound(CatalogV2Error):
    """Preço de tabela ausente para o meio/parcelamento pedido."""


class CatalogV2InvalidPayment(CatalogV2Error):
    """Meio ou parcelamento inválido para o produto."""


class CatalogV2NotFound(CatalogV2Error):
    """Assinatura ou passe inexistente, ou de outro jogador."""


class CatalogV2AlreadyActive(CatalogV2Error):
    """Já existe assinatura ou passe vigente para o jogador."""


class CatalogV2PaymentRequired(CatalogV2Error):
    """Operação exige compra já paga."""


class CatalogV2ReceiptUnavailable(CatalogV2Error):
    """Recibo só existe depois do pagamento confirmado."""


class CatalogV2RefundDisabled(CatalogV2Error):
    """Reembolso proporcional desligado por configuração."""


class CatalogV2RefundNotAllowed(CatalogV2Error):
    """Reembolso recusado: estado ou valor incompatível com o pago."""


class CatalogV2RefundPending(CatalogV2Error):
    """Estorno já está pendente no PSP; não há reconciliação automática."""


class CatalogV2RefundFailed(CatalogV2Error):
    """Estorno recusado pelo PSP; a próxima tentativa reutiliza a mesma linha."""


class CatalogV2Conflict(CatalogV2Error):
    """Estado incompatível com a transição pedida."""
