import { useQuery } from "@tanstack/react-query";

import { ErrorNotice, SkeletonList } from "../../components/Feedback";
import { Modal } from "../../components/ui/Modal";
import { api } from "../../lib/api";
import {
  disputeStatusLabel,
  fiscalStatusLabel,
  formatDate,
  formatDateRange,
  formatError,
  formatMoney,
  ledgerEntryLabel,
  paymentStatusLabel,
  releaseStatusLabel,
  requestIdOf,
  shortId,
} from "../../lib/format";
import { queryKeys } from "../../lib/query";

const LEDGER_STATUS_LABEL: Record<string, string> = {
  POSTED: "Registrado",
  PENDING: "Pendente",
};

function receiptLabel(reference: string | null): string {
  if (!reference) return "Sem comprovante enquanto pendente";
  if (reference.startsWith("simulated:")) return `${reference} (comprovante simulado)`;
  if (reference.startsWith("bank:")) return `${reference} (comprovante bancário)`;
  return reference;
}

export function BookingFinancialDialog({
  organizationId,
  bookingId,
  onClose,
}: {
  organizationId: string;
  bookingId: string;
  onClose: () => void;
}) {
  const query = useQuery({
    queryKey: queryKeys.bookingFinancial(organizationId, bookingId),
    queryFn: () => api.getBookingFinancial(organizationId, bookingId),
    enabled: Boolean(bookingId),
  });

  const data = query.data;

  return (
    <Modal
      open
      title={`Detalhe financeiro da reserva #${shortId(bookingId)}`}
      description="Valores congelados na reserva, repasse e documentos. O valor do espaço é o repasse da quadra."
      onClose={onClose}
      size="lg"
    >
      {query.isPending ? (
        <SkeletonList rows={3} label="Carregando detalhe financeiro..." />
      ) : query.error ? (
        <ErrorNotice
          message={formatError(query.error)}
          requestId={requestIdOf(query.error)}
          onRetry={() => void query.refetch()}
        />
      ) : data ? (
        <div className="stack">
          <section aria-labelledby="booking-financial-pricing">
            <h3 id="booking-financial-pricing">Valores da reserva</h3>
            <dl className="dialog-summary dialog-summary--lead">
              <div>
                <dt>Valor do espaço (repasse ao estabelecimento)</dt>
                <dd className="dialog-summary__amount tabular-nums">
                  {formatMoney(data.pricing.venue_price_cents)}
                </dd>
              </div>
              <div>
                <dt>Total pago pelo jogador</dt>
                <dd className="tabular-nums">{formatMoney(data.pricing.total_cents)}</dd>
              </div>
              <div>
                <dt>Versão de preço</dt>
                <dd className="mono">{data.pricing.pricing_version}</dd>
              </div>
            </dl>
            <p className="hint">
              O total pago inclui a comissão de intermediação do JOGA, que não é repasse do
              estabelecimento.
            </p>
          </section>

          <section aria-labelledby="booking-financial-release">
            <h3 id="booking-financial-release">Repasse ao fornecedor</h3>
            {data.release ? (
              <dl className="dialog-summary">
                <div>
                  <dt>Status</dt>
                  <dd>{releaseStatusLabel(data.release.status)}</dd>
                </div>
                <div>
                  <dt>Repasse desta reserva</dt>
                  <dd className="tabular-nums">{formatMoney(data.release.amount_cents)}</dd>
                </div>
                <div>
                  <dt>Elegível em</dt>
                  <dd>{formatDate(data.release.eligible_at, data.release.timezone)}</dd>
                </div>
                <div>
                  <dt>Repassado em</dt>
                  <dd>
                    {data.release.released_at
                      ? formatDate(data.release.released_at, data.release.timezone)
                      : "Ainda não repassado"}
                  </dd>
                </div>
                <div>
                  <dt>Contestação até</dt>
                  <dd>{formatDate(data.release.dispute_deadline, data.release.timezone)}</dd>
                </div>
                <div>
                  <dt>Comprovante</dt>
                  <dd>{receiptLabel(data.release.receipt_reference)}</dd>
                </div>
                {data.release.reason ? (
                  <div>
                    <dt>Motivo registrado</dt>
                    <dd>{data.release.reason}</dd>
                  </div>
                ) : null}
              </dl>
            ) : (
              <p className="muted">A reserva ainda não tem registro de repasse.</p>
            )}
          </section>

          <section aria-labelledby="booking-financial-dispute">
            <h3 id="booking-financial-dispute">Contestação</h3>
            {data.dispute ? (
              <>
                <dl className="dialog-summary">
                  <div>
                    <dt>Status</dt>
                    <dd>{disputeStatusLabel(data.dispute.status)}</dd>
                  </div>
                  <div>
                    <dt>Valor contestado</dt>
                    <dd className="tabular-nums">{formatMoney(data.dispute.amount_cents)}</dd>
                  </div>
                  <div>
                    <dt>Prazo</dt>
                    <dd>{formatDate(data.dispute.deadline_at, data.dispute.timezone)}</dd>
                  </div>
                  <div>
                    <dt>Decidida em</dt>
                    <dd>
                      {data.dispute.decided_at
                        ? formatDate(data.dispute.decided_at, data.dispute.timezone)
                        : "Ainda não decidida"}
                    </dd>
                  </div>
                </dl>
                <p>
                  <strong>Motivo:</strong> {data.dispute.reason}
                </p>
                {data.dispute.evidence ? (
                  <p className="hint">
                    <strong>Evidência:</strong> {data.dispute.evidence}
                  </p>
                ) : null}
                {data.dispute.decision_reason ? (
                  <p className="hint">
                    <strong>Decisão da equipe JOGA:</strong> {data.dispute.decision_reason}
                  </p>
                ) : null}
              </>
            ) : (
              <p className="muted">Nenhuma contestação registrada para esta reserva.</p>
            )}
          </section>

          <section aria-labelledby="booking-financial-fiscal">
            <h3 id="booking-financial-fiscal">NFS-e do espaço</h3>
            {data.fiscal_document ? (
              <dl className="dialog-summary">
                <div>
                  <dt>Status</dt>
                  <dd>{fiscalStatusLabel(data.fiscal_document.status)}</dd>
                </div>
                <div>
                  <dt>Valor</dt>
                  <dd className="tabular-nums">{formatMoney(data.fiscal_document.amount_cents)}</dd>
                </div>
                <div>
                  <dt>Número</dt>
                  <dd>{data.fiscal_document.number ?? "Sem número"}</dd>
                </div>
                <div>
                  <dt>Emitida em</dt>
                  <dd>
                    {data.fiscal_document.issued_at
                      ? formatDate(data.fiscal_document.issued_at)
                      : "Não emitida"}
                  </dd>
                </div>
              </dl>
            ) : (
              <p className="muted">Nenhum documento fiscal registrado para esta reserva.</p>
            )}
            <p className="hint">
              Placeholder de exibição. Não há emissão fiscal operacional nesta fase.
            </p>
          </section>

          <section aria-labelledby="booking-financial-ledger">
            <h3 id="booking-financial-ledger">Lançamentos do ledger</h3>
            {data.ledger.length === 0 ? (
              <p className="muted">Nenhum lançamento para esta reserva.</p>
            ) : (
              <ul className="booking-list">
                {data.ledger.map((entry) => (
                  <li key={entry.id} className="booking-card booking-card--compact">
                    <div className="booking-card__top">
                      <div>
                        <strong>{ledgerEntryLabel(entry.entry_type)}</strong>
                        <p className="muted">
                          {formatDate(entry.created_at)} ·{" "}
                          {LEDGER_STATUS_LABEL[entry.status] ?? entry.status}
                        </p>
                      </div>
                      <div className="booking-card__price">
                        <span>Valor do lançamento</span>
                        <strong>{formatMoney(entry.amount_cents)}</strong>
                      </div>
                    </div>
                  </li>
                ))}
              </ul>
            )}
          </section>

          <section aria-labelledby="booking-financial-refunds">
            <h3 id="booking-financial-refunds">Reembolsos</h3>
            {data.refunds.length === 0 ? (
              <p className="muted">Nenhum reembolso registrado.</p>
            ) : (
              <ul className="booking-list">
                {data.refunds.map((refund) => (
                  <li key={refund.id} className="booking-card booking-card--compact">
                    <div className="booking-card__top">
                      <div>
                        <strong className="tabular-nums">{formatMoney(refund.amount_cents)}</strong>
                        <p className="muted">
                          {paymentStatusLabel(refund.status)} ·{" "}
                          {refund.processed_at
                            ? `processado em ${formatDate(refund.processed_at)}`
                            : `criado em ${formatDate(refund.created_at)}`}
                        </p>
                        {refund.reason ? <p className="hint">{refund.reason}</p> : null}
                      </div>
                    </div>
                  </li>
                ))}
              </ul>
            )}
          </section>

          {data.release ? (
            <p className="hint">
              Reserva de{" "}
              {formatDateRange(data.release.starts_at, data.release.ends_at, data.release.timezone)}
              .
            </p>
          ) : null}
        </div>
      ) : null}
    </Modal>
  );
}
