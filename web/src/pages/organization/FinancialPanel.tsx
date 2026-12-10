import { keepPreviousData, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect, useMemo, useRef, useState, type FormEvent } from "react";
import { useSearchParams } from "react-router-dom";

import { EmptyState, ErrorNotice, InfoNotice, SkeletonList } from "../../components/Feedback";
import { DataFreshness } from "../../components/ui/DataFreshness";
import { SelectField, TextareaField, TextField } from "../../components/ui/Field";
import { PhoneField } from "../../components/ui/PhoneField";
import { Modal } from "../../components/ui/Modal";
import { Pagination } from "../../components/ui/Pagination";
import { SectionHeading } from "../../components/ui/PageHeader";
import { useToast } from "../../components/ui/toast-context";
import { api } from "../../lib/api";
import {
  disputeStatusLabel,
  formatDate,
  formatDateRange,
  formatError,
  formatMoney,
  ledgerEntryLabel,
  payoutStatusLabel,
  releaseStatusLabel,
  requestIdOf,
  shortId,
} from "../../lib/format";
import { DEFAULT_COUNTRY, toE164 } from "../../lib/phone";
import { oldestUpdateAt, queryKeys } from "../../lib/query";
import { useCompactLayout } from "../../lib/useCompactLayout";
import { nextReleaseLabel, useNextRelease } from "../../lib/useNextRelease";
import {
  cnpjError,
  formatCnpj,
  normalizeCnpj,
  pixKeyError,
  type PixKeyType,
} from "../../lib/validation";
import type {
  FinancialDisputeListResponse,
  FinancialStatementListResponse,
  Organization,
  Receivable,
  ReceivableListResponse,
} from "../../types";
import { BookingFinancialDialog } from "./BookingFinancialDialog";

const PIX_TYPE_LABELS: Record<PixKeyType, string> = {
  cnpj: "CNPJ",
  email: "E-mail",
  phone: "Telefone",
  random: "Chave aleatória",
};

const PIX_PLACEHOLDERS: Record<PixKeyType, string> = {
  cnpj: "00.000.000/0000-00",
  email: "financeiro@arena.com.br",
  phone: "11 98765-4321",
  random: "00000000-0000-0000-0000-000000000000",
};

const PAGE_SIZE = 50;

const RECEIVABLE_STATUS: Array<{ value: string | null; label: string }> = [
  { value: null, label: "Todos" },
  { value: "PENDING", label: "Pendentes" },
  { value: "RELEASED", label: "Repassados" },
  { value: "FAILED", label: "Falharam" },
  { value: "REVERSED", label: "Revertidos" },
];

const DISPUTE_STATUS: Array<{ value: string | null; label: string }> = [
  { value: null, label: "Todas" },
  { value: "OPEN", label: "Em análise" },
  { value: "ACCEPTED", label: "Procedentes" },
  { value: "REJECTED", label: "Improcedentes" },
  { value: "WITHDRAWN", label: "Retiradas" },
];

function receiptLabel(reference: string): string {
  if (reference.startsWith("simulated:")) return `${reference} (comprovante simulado)`;
  if (reference.startsWith("bank:")) return `${reference} (comprovante bancário)`;
  return reference;
}

function deadlinePassed(value: string): boolean {
  const date = new Date(value);
  return !Number.isNaN(date.getTime()) && date.getTime() <= Date.now();
}

function monthBounds(): { from: string; to: string } {
  const now = new Date();
  return {
    from: new Date(now.getFullYear(), now.getMonth(), 1, 0, 0, 0, 0).toISOString(),
    to: new Date(now.getFullYear(), now.getMonth() + 1, 0, 23, 59, 59, 999).toISOString(),
  };
}

function parsePage(value: string | null): number {
  const page = Number(value);
  return Number.isInteger(page) && page > 0 ? page : 1;
}

function statusFromParam(
  value: string | null,
  options: Array<{ value: string | null }>,
): string | null {
  if (!value) return null;
  return options.some((option) => option.value === value) ? value : null;
}

export function FinancialPanel({ organization }: { organization: Organization }) {
  const queryClient = useQueryClient();
  const toast = useToast();
  const [searchParams, setSearchParams] = useSearchParams();
  const compact = useCompactLayout();
  const receivablesListRef = useRef<HTMLUListElement>(null);
  const releasesSectionRef = useRef<HTMLDivElement>(null);
  const statementListRef = useRef<HTMLUListElement>(null);
  const disputesListRef = useRef<HTMLUListElement>(null);
  const [retained, setRetained] = useState<{
    organizationId: string;
    receivables?: ReceivableListResponse;
    statement?: FinancialStatementListResponse;
    disputes?: FinancialDisputeListResponse;
  }>(() => ({ organizationId: organization.id }));
  const receivableStatus = statusFromParam(searchParams.get("receivableStatus"), RECEIVABLE_STATUS);
  const receivablePage = parsePage(searchParams.get("receivablePage"));
  const receivableOffset = (receivablePage - 1) * PAGE_SIZE;
  const statementPage = parsePage(searchParams.get("statementPage"));
  const statementOffset = (statementPage - 1) * PAGE_SIZE;
  const disputeStatus = statusFromParam(searchParams.get("disputeStatus"), DISPUTE_STATUS);
  const disputePage = parsePage(searchParams.get("disputePage"));
  const disputeOffset = (disputePage - 1) * PAGE_SIZE;
  const [detailBookingId, setDetailBookingId] = useState<string | null>(null);

  const [cnpjInput, setCnpjInput] = useState("");
  const [keyType, setKeyType] = useState<PixKeyType>("cnpj");
  const [keyValue, setKeyValue] = useState("");
  const [phoneDigits, setPhoneDigits] = useState("");
  const [payoutErrors, setPayoutErrors] = useState<Record<string, string>>({});
  const [payoutError, setPayoutError] = useState<unknown>(null);

  const [disputeTarget, setDisputeTarget] = useState<Receivable | null>(null);
  const [disputeReason, setDisputeReason] = useState("");
  const [disputeEvidence, setDisputeEvidence] = useState("");
  const [disputeErrors, setDisputeErrors] = useState<Record<string, string>>({});
  const [disputeActionError, setDisputeActionError] = useState<unknown>(null);

  const canManage = organization.role === "OWNER" || organization.role === "ADMIN";
  const { from: monthFrom, to: monthTo } = useMemo(() => monthBounds(), []);
  const monthLabel = useMemo(
    () => new Intl.DateTimeFormat("pt-BR", { month: "long", year: "numeric" }).format(new Date()),
    [],
  );

  const summaryQuery = useQuery({
    queryKey: queryKeys.financialSummary(organization.id),
    queryFn: () => api.getOrganizationFinancialSummary(organization.id),
  });
  const nextReleaseQuery = useNextRelease(organization.id);
  const commissionMonthQuery = useQuery({
    queryKey: [...queryKeys.commission(organization.id, monthFrom, monthTo), 1],
    queryFn: () =>
      api.getFinancialCommission(organization.id, {
        from: monthFrom,
        to: monthTo,
        limit: 1,
        offset: 0,
      }),
  });
  const receivablesQuery = useQuery({
    queryKey: [
      ...queryKeys.receivables(organization.id),
      receivableStatus,
      PAGE_SIZE,
      receivableOffset,
    ],
    queryFn: () =>
      api.listReceivables(organization.id, {
        status: receivableStatus,
        limit: PAGE_SIZE,
        offset: receivableOffset,
      }),
    placeholderData: keepPreviousData,
  });
  const statementQuery = useQuery({
    queryKey: [...queryKeys.statement(organization.id), PAGE_SIZE, statementOffset],
    queryFn: () => api.getFinancialStatement(organization.id, PAGE_SIZE, statementOffset),
    placeholderData: keepPreviousData,
  });
  const disputesQuery = useQuery({
    queryKey: [...queryKeys.disputes(organization.id), disputeStatus, PAGE_SIZE, disputeOffset],
    queryFn: () =>
      api.listFinancialDisputes(organization.id, {
        status: disputeStatus,
        limit: PAGE_SIZE,
        offset: disputeOffset,
      }),
    placeholderData: keepPreviousData,
  });

  // O KPI de repasses da visão geral leva à lista, não ao topo do Financeiro.
  // O foco continua no botão da aba (padrão da página); aqui só rolamos até o
  // bloco pedido.
  const focusReleases = searchParams.get("receivableFocus") === "1";
  useEffect(() => {
    if (!focusReleases) return;
    const section = releasesSectionRef.current;
    if (!section || typeof section.scrollIntoView !== "function") return;
    section.scrollIntoView({ block: "start" });
  }, [focusReleases]);

  const summary = summaryQuery.data;
  const nextRelease = nextReleaseQuery.data ?? null;
  const nextReleaseText = nextReleaseLabel(
    nextRelease,
    summary?.pending_release_cents ?? 0,
    nextReleaseQuery.isError ? "error" : nextReleaseQuery.isPending ? "loading" : "ready",
  );
  const nextReleaseNote =
    nextReleaseQuery.isError || nextReleaseQuery.isPending || !nextRelease
      ? nextReleaseText
      : `${nextReleaseText} · aguardando liberação ou decisão de contestação`;
  // `keepPreviousData` some quando a consulta falha. Guardar a última resposta
  // bem-sucedida mantém a lista antiga visível no erro (com um aviso local),
  // em vez de trocar o que era verdade por uma tela vazia. A atualização é
  // derivada no render (padrão do React para estado que depende de props).
  if (
    retained.organizationId !== organization.id ||
    (receivablesQuery.data !== undefined && receivablesQuery.data !== retained.receivables) ||
    (statementQuery.data !== undefined && statementQuery.data !== retained.statement) ||
    (disputesQuery.data !== undefined && disputesQuery.data !== retained.disputes)
  ) {
    setRetained((previous) => {
      if (previous.organizationId !== organization.id) {
        return {
          organizationId: organization.id,
          receivables: receivablesQuery.data,
          statement: statementQuery.data,
          disputes: disputesQuery.data,
        };
      }
      return {
        organizationId: organization.id,
        receivables: receivablesQuery.data ?? previous.receivables,
        statement: statementQuery.data ?? previous.statement,
        disputes: disputesQuery.data ?? previous.disputes,
      };
    });
  }
  const receivablesData =
    receivablesQuery.data ??
    (retained.organizationId === organization.id ? retained.receivables : undefined);
  const statementData =
    statementQuery.data ??
    (retained.organizationId === organization.id ? retained.statement : undefined);
  const disputesData =
    disputesQuery.data ??
    (retained.organizationId === organization.id ? retained.disputes : undefined);
  const receivables = receivablesData?.receivables ?? [];
  const receivablesTotal = receivablesData?.total ?? 0;
  const statement = statementData?.entries ?? [];
  const statementTotal = statementData?.total ?? 0;
  const disputes = disputesData?.disputes ?? [];
  const disputesTotal = disputesData?.total ?? 0;
  const hasReceivables = receivablesData !== undefined;
  const hasStatement = statementData !== undefined;
  const hasDisputes = disputesData !== undefined;
  const loading =
    summaryQuery.isPending ||
    receivablesQuery.isPending ||
    statementQuery.isPending ||
    disputesQuery.isPending;
  // O cabeçalho cobre o resumo financeiro (summary + comissão do mês). Cada
  // lista abaixo anuncia o próprio refetch; incluir as listas aqui faria o topo
  // parecer mais novo do que repasses/extrato ainda não atualizados.
  const summaryUpdatedAt = oldestUpdateAt(
    summaryQuery.dataUpdatedAt,
    commissionMonthQuery.dataUpdatedAt,
  );
  // O frescor global cobre o resumo; cada lista anuncia o próprio refetch no
  // lugar em que a dúvida acontece (não repete "Atualizando…" para a tela toda).
  // A data do próximo repasse tem estado próprio e não apaga o horário dos
  // valores quando a consulta falha.
  const summaryFetching = summaryQuery.isFetching || commissionMonthQuery.isFetching;
  const receivablesFetching = receivablesQuery.isFetching && hasReceivables;
  const statementFetching = statementQuery.isFetching && hasStatement;
  const disputesFetching = disputesQuery.isFetching && hasDisputes;
  const summaryError = summaryQuery.error ?? commissionMonthQuery.error;

  const invalidateFinancial = async () => {
    await Promise.all([
      queryClient.invalidateQueries({ queryKey: queryKeys.financialSummary(organization.id) }),
      queryClient.invalidateQueries({ queryKey: queryKeys.receivables(organization.id) }),
      queryClient.invalidateQueries({ queryKey: queryKeys.nextRelease(organization.id) }),
      queryClient.invalidateQueries({ queryKey: queryKeys.statement(organization.id) }),
      queryClient.invalidateQueries({
        queryKey: ["organizations", organization.id, "financial-commission"],
      }),
      queryClient.invalidateQueries({ queryKey: queryKeys.disputes(organization.id) }),
      queryClient.invalidateQueries({ queryKey: queryKeys.audit(organization.id) }),
    ]);
  };

  function updateFilters(updates: Record<string, string | null>) {
    const params = new URLSearchParams(searchParams);
    for (const [key, value] of Object.entries(updates)) {
      if (value) params.set(key, value);
      else params.delete(key);
    }
    setSearchParams(params);
  }

  const payoutMutation = useMutation({
    mutationFn: (payload: { legal_document: string; pix_key_type: string; pix_key: string }) =>
      api.updatePayout(organization.id, payload),
    onSuccess: (updated) => {
      queryClient.setQueryData(queryKeys.organization(organization.id), updated);
      setCnpjInput("");
      setKeyValue("");
      setPhoneDigits("");
      setPayoutErrors({});
      setPayoutError(null);
      toast.push({
        title: "Destino de repasse atualizado",
        description:
          "O CNPJ e a chave Pix foram registrados. O status de prontidão vem do servidor.",
      });
      void queryClient.invalidateQueries({ queryKey: queryKeys.audit(organization.id) });
    },
    onError: (caught) => setPayoutError(caught),
  });

  const disputeMutation = useMutation({
    mutationFn: () =>
      api.openFinancialDispute(organization.id, {
        booking_id: disputeTarget?.booking_id ?? "",
        reason: disputeReason.trim(),
        evidence: disputeEvidence.trim() || null,
      }),
    onSuccess: async () => {
      setDisputeTarget(null);
      setDisputeReason("");
      setDisputeEvidence("");
      setDisputeErrors({});
      setDisputeActionError(null);
      toast.push({
        title: "Contestação registrada",
        description: "O repasse desta reserva fica suspenso até a análise da equipe JOGA.",
      });
      await invalidateFinancial();
    },
    onError: (caught) => setDisputeActionError(caught),
  });

  function normalizedPixKey(): string {
    if (keyType === "cnpj") return normalizeCnpj(keyValue);
    if (keyType === "email") return keyValue.trim().toLowerCase();
    if (keyType === "phone") return toE164(DEFAULT_COUNTRY, phoneDigits);
    return keyValue.trim();
  }

  function savePayout(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const next: Record<string, string> = {};
    const documentValidation = cnpjError(cnpjInput);
    if (documentValidation) next.document = documentValidation;
    const keyValidation = pixKeyError(keyType, normalizedPixKey());
    if (keyValidation) next.key = keyValidation;
    if (Object.keys(next).length > 0) {
      setPayoutErrors(next);
      const first = next.document ? "payout-document" : "payout-key";
      document.getElementById(first)?.focus();
      return;
    }
    setPayoutErrors({});
    setPayoutError(null);
    payoutMutation.mutate({
      legal_document: normalizeCnpj(cnpjInput),
      pix_key_type: keyType,
      pix_key: normalizedPixKey(),
    });
  }

  function openDispute(receivable: Receivable) {
    setDisputeTarget(receivable);
    setDisputeReason("");
    setDisputeEvidence("");
    setDisputeErrors({});
    setDisputeActionError(null);
  }

  function submitDispute(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const next: Record<string, string> = {};
    if (!disputeReason.trim()) next.reason = "Informe o motivo da contestação.";
    else if (disputeReason.trim().length > 500) {
      next.reason = "O motivo deve ter no máximo 500 caracteres.";
    }
    if (disputeEvidence.length > 2000) {
      next.evidence = "A evidência deve ter no máximo 2.000 caracteres.";
    }
    if (Object.keys(next).length > 0) {
      setDisputeErrors(next);
      document.getElementById(next.reason ? "dispute-reason" : "dispute-evidence")?.focus();
      return;
    }
    setDisputeErrors({});
    setDisputeActionError(null);
    disputeMutation.mutate();
  }

  return (
    <section className="stack financial-panel">
      <div className="card">
        <SectionHeading
          title="Financeiro"
          description="Repasses ao fornecedor, destino do PIX e extrato das reservas."
          actions={<DataFreshness updatedAt={summaryUpdatedAt} fetching={summaryFetching} />}
        />

        {summaryError ? (
          <ErrorNotice
            message={formatError(summaryError)}
            requestId={requestIdOf(summaryError)}
            onRetry={() => {
              void summaryQuery.refetch();
              void commissionMonthQuery.refetch();
            }}
          />
        ) : null}

        {loading && !summary ? (
          <SkeletonList rows={2} label="Carregando resumo financeiro..." />
        ) : summary ? (
          <>
            <h3>Resumo financeiro</h3>
            <div className="financial-groups">
              <section className="financial-group" aria-labelledby="financial-group-month">
                <div className="financial-group__head">
                  <h4 id="financial-group-month">Valor do espaço no mês</h4>
                  <p className="hint">
                    Repasse devido ao estabelecimento pelas reservas confirmadas no período.
                  </p>
                </div>
                <dl className="financial-summary financial-summary--hero">
                  <div>
                    <dt>Confirmado em {monthLabel}</dt>
                    <dd>
                      {commissionMonthQuery.error
                        ? "—"
                        : commissionMonthQuery.isPending
                          ? "…"
                          : formatMoney(commissionMonthQuery.data?.totals.venue_price_cents ?? 0)}
                    </dd>
                    <dd className="financial-summary__note">
                      Soma do valor do espaço das reservas confirmadas no período.
                    </dd>
                  </div>
                </dl>
              </section>

              <section className="financial-group" aria-labelledby="financial-group-releases">
                <div className="financial-group__head">
                  <h4 id="financial-group-releases">Repasses ao estabelecimento</h4>
                  <p className="hint">
                    Saldo acumulado de todos os repasses. Uma contestação aberta suspende a
                    liberação até a decisão da equipe JOGA.
                  </p>
                </div>
                <dl className="financial-summary">
                  <div>
                    <dt>Repasses a liberar</dt>
                    <dd>{formatMoney(summary.pending_release_cents)}</dd>
                    <dd className="financial-summary__note">{nextReleaseNote}</dd>
                  </div>
                  <div>
                    <dt>Já repassado</dt>
                    <dd>{formatMoney(summary.released_cents)}</dd>
                    <dd className="financial-summary__note">Registrado no ledger do fornecedor</dd>
                  </div>
                  <div>
                    <dt>Em contestação</dt>
                    <dd>{formatMoney(summary.disputed_cents)}</dd>
                    <dd className="financial-summary__note">
                      Continua nos repasses a liberar até a decisão
                    </dd>
                  </div>
                  <div>
                    <dt>Repasse com falha</dt>
                    <dd>{formatMoney(summary.failed_cents)}</dd>
                    <dd className="financial-summary__note">
                      Exige conferência antes de uma nova tentativa
                    </dd>
                  </div>
                  <div>
                    <dt>Reembolsado ao jogador</dt>
                    <dd>{formatMoney(summary.refunded_cents)}</dd>
                    <dd className="financial-summary__note">
                      Reembolso após repasse aparece como repasse revertido
                    </dd>
                  </div>
                </dl>
              </section>
            </div>
          </>
        ) : null}

        <h3>Destino do repasse</h3>
        <div className="payout-status">
          <span
            className={organization.payout_ready ? "badge badge--active" : "badge badge--warning"}
          >
            {organization.payout_ready ? "Destino configurado" : "Destino pendente"}
          </span>
          <span className="badge badge--muted">
            {payoutStatusLabel(organization.payout_status)}
          </span>
          <small>
            {organization.pix_key_type
              ? `${PIX_TYPE_LABELS[organization.pix_key_type as PixKeyType] ?? organization.pix_key_type}: ${
                  organization.pix_key_masked ?? "chave não cadastrada"
                }`
              : "Nenhuma chave Pix cadastrada"}
          </small>
          {!organization.payout_ready && canManage ? (
            <button
              type="button"
              className="button button--small button--ghost"
              onClick={() =>
                document.getElementById("payout-settings")?.scrollIntoView({ block: "start" })
              }
            >
              Configurar agora
            </button>
          ) : null}
        </div>
        <p className="muted">
          A reserva paga só é aberta com CNPJ e chave Pix de titularidade do estabelecimento ativos.
          O operador consulta o financeiro, mas apenas proprietário ou administrador altera o
          destino.
        </p>

        <InfoNotice>
          <p>
            O valor do espaço é seu e não é descontado do repasse. Não há transferência real nesta
            fase beta.
          </p>
          <p>
            O repasse fica elegível em <strong>início da reserva + 2 h</strong>. Uma contestação
            aberta suspende o repasse. A decisão é auditada pela equipe JOGA.
          </p>
        </InfoNotice>
      </div>

      <div className="card" id="payout-settings">
        <h3>Configurar destino de repasse</h3>
        {canManage ? (
          <form className="form form--inline" onSubmit={savePayout} noValidate>
            <div className="form-row">
              <TextField
                id="payout-document"
                label="CNPJ"
                value={cnpjInput}
                onChange={(event) => {
                  setCnpjInput(formatCnpj(event.target.value));
                  if (payoutErrors.document) {
                    setPayoutErrors((current) => ({ ...current, document: "" }));
                  }
                }}
                error={payoutErrors.document}
                placeholder="00.000.000/0000-00"
                hint="O CNPJ precisa ser válido e de titularidade do estabelecimento."
                inputMode="numeric"
                maxLength={18}
                autoComplete="off"
                required
              />
              <SelectField
                id="payout-key-type"
                label="Tipo de chave Pix"
                value={keyType}
                onChange={(event) => {
                  setKeyType(event.target.value as PixKeyType);
                  setKeyValue("");
                  setPhoneDigits("");
                  setPayoutErrors((current) => ({ ...current, key: "" }));
                }}
              >
                {(Object.keys(PIX_TYPE_LABELS) as PixKeyType[]).map((type) => (
                  <option key={type} value={type}>
                    {PIX_TYPE_LABELS[type]}
                  </option>
                ))}
              </SelectField>
            </div>

            {keyType === "phone" ? (
              <PhoneField
                id="payout-key"
                label="Chave Pix (telefone)"
                countryCode="BR"
                lockCountry
                onCountryCodeChange={() => undefined}
                value={phoneDigits}
                onChange={(digits) => {
                  setPhoneDigits(digits);
                  if (payoutErrors.key) {
                    setPayoutErrors((current) => ({ ...current, key: "" }));
                  }
                }}
                error={payoutErrors.key}
                hint="Somente números brasileiros. O +55 é aplicado automaticamente."
              />
            ) : (
              <TextField
                id="payout-key"
                label="Chave Pix"
                value={keyValue}
                onChange={(event) => {
                  const next =
                    keyType === "cnpj" ? formatCnpj(event.target.value) : event.target.value;
                  setKeyValue(next);
                  if (payoutErrors.key) {
                    setPayoutErrors((current) => ({ ...current, key: "" }));
                  }
                }}
                error={payoutErrors.key}
                placeholder={PIX_PLACEHOLDERS[keyType]}
                hint={
                  keyType === "cnpj"
                    ? "Pode ser o mesmo CNPJ informado acima."
                    : keyType === "random"
                      ? "Formato UUID, com 36 caracteres."
                      : "Chave de titularidade do CNPJ."
                }
                type={keyType === "email" ? "email" : "text"}
                inputMode={keyType === "cnpj" ? "numeric" : undefined}
                maxLength={keyType === "cnpj" ? 18 : keyType === "random" ? 36 : 77}
                required
              />
            )}

            {payoutError ? (
              <ErrorNotice
                message={formatError(payoutError)}
                requestId={requestIdOf(payoutError)}
              />
            ) : null}

            <div className="form-actions">
              <button
                type="submit"
                className="button button--primary"
                disabled={payoutMutation.isPending}
                aria-busy={payoutMutation.isPending || undefined}
              >
                {payoutMutation.isPending ? "Salvando..." : "Salvar destino de repasse"}
              </button>
            </div>
          </form>
        ) : (
          <p className="muted">Somente proprietário ou administrador altera o repasse.</p>
        )}
      </div>

      <div className="card" ref={releasesSectionRef}>
        <SectionHeading
          title="Repasses ao fornecedor"
          description="O valor exibido é devido ao estabelecimento. A liquidação é simulada no ledger; não há transferência real."
          actions={
            <DataFreshness
              updatedAt={receivablesQuery.dataUpdatedAt}
              fetching={receivablesFetching}
            />
          }
        />
        <div className="segmented segmented--wrap" role="group" aria-label="Filtrar repasses">
          {RECEIVABLE_STATUS.map((option) => (
            <button
              key={option.value ?? "all"}
              type="button"
              className={
                receivableStatus === option.value ? "segmented__item is-active" : "segmented__item"
              }
              aria-pressed={receivableStatus === option.value}
              onClick={() =>
                updateFilters({ receivableStatus: option.value, receivablePage: null })
              }
            >
              {option.label}
            </button>
          ))}
        </div>
        {compact ? (
          <Pagination
            total={receivablesTotal}
            limit={PAGE_SIZE}
            offset={receivableOffset}
            onChange={(offset) =>
              updateFilters({
                receivablePage: offset === 0 ? null : String(offset / PAGE_SIZE + 1),
              })
            }
            disabled={receivablesQuery.isFetching}
            focusTargetRef={receivablesListRef}
          />
        ) : null}
        {receivablesQuery.isPending && !hasReceivables ? (
          <SkeletonList rows={2} label="Carregando repasses..." />
        ) : null}
        {receivablesQuery.error ? (
          <ErrorNotice
            message={formatError(receivablesQuery.error)}
            requestId={requestIdOf(receivablesQuery.error)}
            onRetry={() => void receivablesQuery.refetch()}
          />
        ) : null}
        {hasReceivables && receivables.length === 0 && !receivablesQuery.error ? (
          <EmptyState title="Nenhum repasse">
            Reservas concluídas aparecem aqui quando houver valor liberável.
          </EmptyState>
        ) : null}
        {receivables.length > 0 ? (
          <ul
            className="booking-list"
            ref={receivablesListRef}
            tabIndex={-1}
            aria-label="Repasses ao fornecedor"
            aria-busy={receivablesFetching || undefined}
          >
            {receivables.map((item) => (
              <li key={item.release_id} className="booking-card">
                <div className="booking-card__top">
                  <div>
                    <span
                      className={
                        item.status === "RELEASED"
                          ? "badge badge--success"
                          : item.status === "FAILED" || item.status === "REVERSED"
                            ? "badge badge--danger"
                            : item.has_open_dispute
                              ? "badge badge--warning"
                              : "badge badge--muted"
                      }
                    >
                      {releaseStatusLabel(item.status)}
                    </span>
                    <h3>{formatDateRange(item.starts_at, item.ends_at, item.timezone)}</h3>
                    <p className="muted">
                      Reserva <span className="mono">#{shortId(item.booking_id)}</span> · repasse
                      elegível em {formatDate(item.eligible_at, item.timezone)}
                    </p>
                    <p className="hint">
                      Contestação até {formatDate(item.dispute_deadline, item.timezone)}.
                    </p>
                  </div>
                  <div className="booking-card__price">
                    <span>Valor do espaço</span>
                    <strong>{formatMoney(item.amount_cents)}</strong>
                  </div>
                </div>
                {item.released_at ? (
                  <p className="hint">
                    Repasse registrado no ledger em {formatDate(item.released_at, item.timezone)}.
                  </p>
                ) : null}
                {item.receipt_reference ? (
                  <p className="hint">
                    Comprovante:{" "}
                    <span className="mono">{receiptLabel(item.receipt_reference)}</span>
                  </p>
                ) : null}
                {item.has_open_dispute ? (
                  <p className="booking-card__reason">
                    Contestação em análise — o repasse fica suspenso até a decisão.
                  </p>
                ) : null}
                {item.reason ? <p className="hint">Motivo: {item.reason}</p> : null}
                <div className="booking-card__actions">
                  <button
                    type="button"
                    className="button button--small button--ghost"
                    onClick={() => setDetailBookingId(item.booking_id)}
                  >
                    Ver detalhe financeiro
                  </button>
                  {canManage && item.status === "PENDING" && !item.has_open_dispute ? (
                    deadlinePassed(item.dispute_deadline) ? (
                      <span className="hint">Prazo de contestação encerrado.</span>
                    ) : (
                      <button
                        type="button"
                        className="button button--small button--danger"
                        onClick={() => openDispute(item)}
                      >
                        Contestar repasse
                      </button>
                    )
                  ) : null}
                </div>
              </li>
            ))}
          </ul>
        ) : null}
        {compact ? null : (
          <Pagination
            total={receivablesTotal}
            limit={PAGE_SIZE}
            offset={receivableOffset}
            onChange={(offset) =>
              updateFilters({
                receivablePage: offset === 0 ? null : String(offset / PAGE_SIZE + 1),
              })
            }
            disabled={receivablesQuery.isFetching}
            focusTargetRef={receivablesListRef}
          />
        )}
      </div>

      <div className="card">
        <SectionHeading
          title="Contestações"
          description="Canal do estabelecimento. A decisão é da equipe JOGA e fica registrada com justificativa."
          actions={
            <DataFreshness updatedAt={disputesQuery.dataUpdatedAt} fetching={disputesFetching} />
          }
        />
        <div className="segmented segmented--wrap" role="group" aria-label="Filtrar contestações">
          {DISPUTE_STATUS.map((option) => (
            <button
              key={option.value ?? "all"}
              type="button"
              className={
                disputeStatus === option.value ? "segmented__item is-active" : "segmented__item"
              }
              aria-pressed={disputeStatus === option.value}
              onClick={() => updateFilters({ disputeStatus: option.value, disputePage: null })}
            >
              {option.label}
            </button>
          ))}
        </div>
        {compact ? (
          <Pagination
            total={disputesTotal}
            limit={PAGE_SIZE}
            offset={disputeOffset}
            onChange={(offset) =>
              updateFilters({
                disputePage: offset === 0 ? null : String(offset / PAGE_SIZE + 1),
              })
            }
            disabled={disputesQuery.isFetching}
            focusTargetRef={disputesListRef}
          />
        ) : null}
        {disputesQuery.isPending && !hasDisputes ? (
          <SkeletonList rows={2} label="Carregando contestações..." />
        ) : null}
        {disputesQuery.error ? (
          <ErrorNotice
            message={formatError(disputesQuery.error)}
            requestId={requestIdOf(disputesQuery.error)}
            onRetry={() => void disputesQuery.refetch()}
          />
        ) : null}
        {hasDisputes && disputes.length === 0 && !disputesQuery.error ? (
          <EmptyState title="Nenhuma contestação">
            Contestações abertas pelo estabelecimento aparecem aqui com prazo e decisão.
          </EmptyState>
        ) : null}
        {disputes.length > 0 ? (
          <ul
            className="booking-list"
            ref={disputesListRef}
            tabIndex={-1}
            aria-label="Contestações"
            aria-busy={disputesFetching || undefined}
          >
            {disputes.map((item) => (
              <li key={item.id} className="booking-card">
                <div className="booking-card__top">
                  <div>
                    <span
                      className={
                        item.status === "OPEN"
                          ? "badge badge--warning"
                          : item.status === "ACCEPTED"
                            ? "badge badge--success"
                            : "badge badge--muted"
                      }
                    >
                      {disputeStatusLabel(item.status)}
                    </span>
                    <p className="hint">Valor contestado</p>
                    <h3 className="tabular-nums">{formatMoney(item.amount_cents)}</h3>
                    <p className="muted">
                      Reserva <span className="mono">#{shortId(item.booking_id)}</span> · aberta em{" "}
                      {formatDate(item.created_at, item.timezone)} · prazo{" "}
                      {formatDate(item.deadline_at, item.timezone)}
                    </p>
                  </div>
                </div>
                <p>
                  <strong>Motivo:</strong> {item.reason}
                </p>
                {item.evidence ? (
                  <p className="hint">
                    <strong>Evidência:</strong> {item.evidence}
                  </p>
                ) : null}
                {item.decided_at ? (
                  <p className="hint">
                    <strong>Decisão:</strong> {disputeStatusLabel(item.status)} em{" "}
                    {formatDate(item.decided_at, item.timezone)}
                    {item.decided_by ? (
                      <>
                        {" "}
                        por <span className="mono">#{shortId(item.decided_by)}</span>
                      </>
                    ) : null}
                    {item.decision_reason ? ` — ${item.decision_reason}` : ""}
                  </p>
                ) : null}
              </li>
            ))}
          </ul>
        ) : null}
        {compact ? null : (
          <Pagination
            total={disputesTotal}
            limit={PAGE_SIZE}
            offset={disputeOffset}
            onChange={(offset) =>
              updateFilters({
                disputePage: offset === 0 ? null : String(offset / PAGE_SIZE + 1),
              })
            }
            disabled={disputesQuery.isFetching}
            focusTargetRef={disputesListRef}
          />
        )}
      </div>

      <div className="card">
        <SectionHeading
          title="Extrato do fornecedor"
          description="Lançamentos que afetam a conta da quadra. Valores pagos pelo jogador não entram como repasse."
          actions={
            <DataFreshness updatedAt={statementQuery.dataUpdatedAt} fetching={statementFetching} />
          }
        />
        {compact ? (
          <Pagination
            total={statementTotal}
            limit={PAGE_SIZE}
            offset={statementOffset}
            onChange={(offset) =>
              updateFilters({
                statementPage: offset === 0 ? null : String(offset / PAGE_SIZE + 1),
              })
            }
            disabled={statementQuery.isFetching}
            focusTargetRef={statementListRef}
          />
        ) : null}
        {statementQuery.isPending && !hasStatement ? (
          <SkeletonList rows={2} label="Carregando extrato..." />
        ) : null}
        {statementQuery.error ? (
          <ErrorNotice
            message={formatError(statementQuery.error)}
            requestId={requestIdOf(statementQuery.error)}
            onRetry={() => void statementQuery.refetch()}
          />
        ) : null}
        {hasStatement && statement.length === 0 && !statementQuery.error ? (
          <EmptyState title="Extrato vazio">
            Pagamentos, reembolsos e repasses aparecem aqui.
          </EmptyState>
        ) : null}
        {statement.length > 0 ? (
          <ul
            className="booking-list"
            ref={statementListRef}
            tabIndex={-1}
            aria-label="Extrato do fornecedor"
            aria-busy={statementFetching || undefined}
          >
            {statement.map((entry) => (
              <li key={entry.id} className="booking-card booking-card--compact">
                <div className="booking-card__top">
                  <div>
                    <span
                      className={
                        entry.direction === "CREDIT"
                          ? "badge badge--success"
                          : "badge badge--danger"
                      }
                    >
                      {entry.direction === "CREDIT" ? "Crédito" : "Débito"}
                    </span>
                    <h3>{ledgerEntryLabel(entry.entry_type)}</h3>
                    <p className="muted">
                      Reserva <span className="mono">#{shortId(entry.booking_id)}</span> ·{" "}
                      {formatDate(entry.created_at)}
                    </p>
                    {entry.entry_type === "VENUE_RELEASE" && entry.release_id ? (
                      <p className="hint">
                        Repasse <span className="mono">#{shortId(entry.release_id)}</span>
                      </p>
                    ) : null}
                  </div>
                  <div className="booking-card__price">
                    <span>Valor do lançamento</span>
                    <strong>{formatMoney(entry.amount_cents)}</strong>
                  </div>
                </div>
                <div className="booking-card__actions">
                  <button
                    type="button"
                    className="button button--small button--ghost"
                    onClick={() => setDetailBookingId(entry.booking_id)}
                  >
                    Ver reserva
                  </button>
                </div>
              </li>
            ))}
          </ul>
        ) : null}
        {compact ? null : (
          <Pagination
            total={statementTotal}
            limit={PAGE_SIZE}
            offset={statementOffset}
            onChange={(offset) =>
              updateFilters({
                statementPage: offset === 0 ? null : String(offset / PAGE_SIZE + 1),
              })
            }
            disabled={statementQuery.isFetching}
            focusTargetRef={statementListRef}
          />
        )}
      </div>

      {detailBookingId ? (
        <BookingFinancialDialog
          organizationId={organization.id}
          bookingId={detailBookingId}
          onClose={() => setDetailBookingId(null)}
        />
      ) : null}

      <Modal
        open={Boolean(disputeTarget)}
        title="Contestar repasse"
        description={
          disputeTarget
            ? `Reserva #${shortId(disputeTarget.booking_id)} · valor do fornecedor ${formatMoney(
                disputeTarget.amount_cents,
              )}. Prazo até ${formatDate(disputeTarget.dispute_deadline, disputeTarget.timezone)}. A contestação suspende o repasse.`
            : undefined
        }
        onClose={disputeMutation.isPending ? () => undefined : () => setDisputeTarget(null)}
        closeOnOverlay={!disputeMutation.isPending}
        size="md"
        footer={
          <>
            <button
              type="button"
              className="button button--ghost"
              onClick={() => setDisputeTarget(null)}
              disabled={disputeMutation.isPending}
            >
              Cancelar
            </button>
            <button
              type="submit"
              form="dispute-form"
              className="button button--danger button--solid-danger"
              disabled={disputeMutation.isPending || !disputeReason.trim()}
              aria-busy={disputeMutation.isPending || undefined}
            >
              {disputeMutation.isPending ? "Registrando..." : "Registrar contestação"}
            </button>
          </>
        }
      >
        <form id="dispute-form" className="form" onSubmit={submitDispute} noValidate>
          <TextareaField
            id="dispute-reason"
            label="Motivo da contestação"
            value={disputeReason}
            onChange={(event) => {
              setDisputeReason(event.target.value);
              if (disputeErrors.reason) {
                setDisputeErrors((current) => ({ ...current, reason: "" }));
              }
            }}
            error={disputeErrors.reason}
            maxLength={500}
            rows={4}
            required
            data-autofocus
          />
          <TextareaField
            id="dispute-evidence"
            label="Evidência (opcional)"
            value={disputeEvidence}
            onChange={(event) => {
              setDisputeEvidence(event.target.value);
              if (disputeErrors.evidence) {
                setDisputeErrors((current) => ({ ...current, evidence: "" }));
              }
            }}
            error={disputeErrors.evidence}
            hint="Texto privado, com acesso restrito à análise. Não inclua dados pessoais desnecessários."
            maxLength={2000}
            rows={3}
          />
          {disputeActionError ? (
            <ErrorNotice
              message={formatError(disputeActionError)}
              requestId={requestIdOf(disputeActionError)}
            />
          ) : null}
        </form>
      </Modal>
    </section>
  );
}
