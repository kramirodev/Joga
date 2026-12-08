import { formatDateRange, formatDay, formatTime } from "../../lib/format";

/**
 * Data e faixa de horário de uma reserva.
 *
 * Reserva no mesmo dia: a data e o intervalo ficam em linhas próprias, para o
 * horário nunca quebrar no meio ("19:00–" / "20:00"). Reserva que atravessa a
 * meia-noite mantém o intervalo completo do formatador padrão, com as duas
 * datas por extenso.
 */
export function BookingWhen({
  startsAt,
  endsAt,
  timeZone,
}: {
  startsAt: string;
  endsAt: string;
  timeZone?: string | null;
}) {
  if (formatDay(startsAt, timeZone) !== formatDay(endsAt, timeZone)) {
    return <>{formatDateRange(startsAt, endsAt, timeZone)}</>;
  }

  return (
    <>
      <span className="booking-when__day">{formatDay(startsAt, timeZone)}</span>
      <span className="booking-when__time">
        {formatTime(startsAt, timeZone)}–{formatTime(endsAt, timeZone)}
      </span>
    </>
  );
}
