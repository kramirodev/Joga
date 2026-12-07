import { useQuery } from "@tanstack/react-query";

import { api } from "./api";
import { queryKeys } from "./query";

/** Intervalo do polling de solicitações de reserva dentro da organização. */
export const BOOKING_REQUESTS_POLL_MS = 30_000;

export function pendingBookingRequestsKey(organizationId: string) {
  return [...queryKeys.bookings(organizationId), { status: "REQUESTED", limit: 1 }] as const;
}

/**
 * Contagem de solicitações aguardando resposta.
 *
 * A mesma query key é compartilhada entre sidebar, aba Reservas e Visão geral,
 * então só existe um polling de 30s por organização. Fora de `/organizations/:id`
 * a query fica desabilitada.
 */
export function usePendingBookingRequests(organizationId: string | null) {
  return useQuery({
    queryKey: pendingBookingRequestsKey(organizationId ?? ""),
    queryFn: () =>
      api.listOrganizationBookings(organizationId ?? "", { status: "REQUESTED", limit: 1 }),
    enabled: Boolean(organizationId),
    refetchInterval: organizationId ? BOOKING_REQUESTS_POLL_MS : false,
    staleTime: BOOKING_REQUESTS_POLL_MS,
  });
}
