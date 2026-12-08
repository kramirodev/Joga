import { formatClock } from "../../lib/format";

/**
 * Frescor do dado exibido em um painel.
 *
 * `updatedAt` é o carimbo (ms) da última resposta bem-sucedida; `0` quer dizer
 * que nenhuma consulta concluiu e nenhum horário é exibido. O horário é sempre
 * o local do navegador — nunca o do servidor.
 *
 * O horário fica fora da região viva: só o aviso de atualização em andamento é
 * anunciado, para não repetir anúncios a cada atualização automática.
 */
export function DataFreshness({ updatedAt, fetching }: { updatedAt: number; fetching: boolean }) {
  const clock = updatedAt > 0 ? formatClock(updatedAt) : "";
  if (!clock && !fetching) return null;

  return (
    <p className="data-freshness">
      {clock ? <span>Atualizado às {clock}</span> : null}
      {clock && fetching ? <span aria-hidden="true"> · </span> : null}
      <span role="status" aria-live="polite" aria-atomic="true">
        {fetching ? "Atualizando…" : ""}
      </span>
    </p>
  );
}
