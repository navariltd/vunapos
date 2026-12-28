import { AllDaySummary } from "./AllDaySummary";
import { KitchenOptions } from "./KitchenOptions";
import { useCallback, useContext, useEffect, useState } from "react";
import { FrappeContext, useFrappePostCall } from "frappe-react-sdk";
import { Clock3, EllipsisVertical, RefreshCw } from "lucide-react";
import { Button } from "../../../components/ui/Button";
import { EmptyState } from "../../../components/ui/EmptyState";
import { getKitchenBoard, vunaMethods } from "../../../services/vunaApi";
import { usePolledData } from "../hooks/usePolledData";
import { useNow } from "../hooks/useNow";
import { subscribeKitchenStation } from "../kitchenRealtime";
import { KitchenActions, PreparationChecklist } from "./KitchenActions";
import { KitchenTicketSheet } from "./KitchenTicketSheet";
import { KitchenDishes } from "./KitchenDishes";
import { kitchenCardTiming, kitchenDuration, secondsSince } from "../kitchenTiming";
import type { KitchenTicketDTO } from "../types";
import { pendingKitchenTickets } from "../kitchenCommand";
import { useOrderDraftStore } from "../stores/orderDraftStore";
import type { KitchenSoundControl } from "../hooks/useKitchenSound";

function StationSubscription({
  name,
  refresh,
  onCreated,
}: {
  name: string;
  refresh: () => Promise<void>;
  onCreated: (name: string) => void;
}) {
  const context = useContext(FrappeContext);
  const socket = context?.socket;
  useEffect(() => {
    if (!socket) return;
    return subscribeKitchenStation(socket, name, refresh, onCreated);
  }, [socket, name, refresh, onCreated]);
  return null;
}

export function KitchenTicketCard({
  ticket: boardTicket,
  now,
  showStation = false,
  onOpen,
  onChanged,
}: {
  ticket: KitchenTicketDTO;
  now: Date;
  showStation?: boolean;
  onOpen: () => void;
  onChanged: () => void;
}) {
  const [confirmation, setConfirmation] = useState<{ from?: string; updated: KitchenTicketDTO } | null>(null);
  const ticket = confirmation && confirmation.from === boardTicket.modified
    ? { ...boardTicket, ...confirmation.updated } : boardTicket;
  const timing = kitchenCardTiming(ticket, now);
  const terminal = ["Served", "Completed", "Cancelled"].includes(ticket.status);
  const sent = ticket.timing?.sent_at || ticket.sent_at;
  const elapsed = terminal
    ? (ticket.timing?.finished_at ? secondsSince(sent, new Date(ticket.timing.finished_at)) : null)
    : secondsSince(sent, now);
  const placed = new Date((ticket.placed_at || ticket.sent_at || "").replace(" ", "T"));
  const color = /^#[0-9a-f]{6}$/i.test(ticket.service_color || "") ? ticket.service_color! : undefined;
  const context = [showStation && ticket.station_label, (terminal || ticket.status === "Ready") && ticket.status, ticket.remake_of && `Remake · ${ticket.remake_of}`].filter(Boolean).join(" · ");
  return (
    <article className={`relative isolate inline-flex w-full min-w-0 break-inside-avoid flex-col overflow-hidden rounded-md border border-outline-variant bg-surface align-top ${ticket.status === "Ready" ? "" : "min-h-56 mb-4"}`}>
      <KitchenActions ticket={ticket} showCancel={false} onChanged={onChanged}
        onConfirmed={(updated) => setConfirmation({ from: boardTicket.modified, updated })}>
      <header className="px-4 pt-2">
        <div className="flex items-center justify-between gap-2">
          <h3 className="min-w-0 flex-1 break-words text-base font-semibold leading-tight">
            {ticket.table_labels ? `Table ${ticket.table_labels}` : ticket.customer_name || ticket.sales_order}
          </h3>
          <span title={timing.text} className={`inline-flex items-center gap-1 whitespace-nowrap rounded px-1 text-xs tabular-nums ${timing.overdue ? "bg-amber-100 text-amber-950" : "text-on-surface-variant"}`}>
            <Clock3 className="size-3.5" aria-hidden="true" />
            <span className="sr-only">{terminal ? "Total time" : timing.overdue ? "Overdue" : "In kitchen"}: </span>
            {elapsed !== null && elapsed >= 86400 ? `${Math.floor(elapsed / 86400)}d ${Math.floor(elapsed / 3600) % 24}h` : kitchenDuration(elapsed)}
          </span>
          <button type="button" aria-label={`Ticket details and actions for ${ticket.name}`} title="Ticket details and actions"
            className="-me-2 flex size-10 shrink-0 items-center justify-center rounded text-on-surface-variant hover:bg-surface-container focus-visible:outline-2" onClick={onOpen}>
            <EllipsisVertical className="size-4" aria-hidden="true" />
          </button>
        </div>
        <div className="flex flex-wrap items-center gap-x-2 gap-y-1 border-b border-outline-variant pb-2 text-xs text-on-surface-variant">
        {ticket.service_type && <span className="rounded bg-surface-container px-2 py-1 font-semibold text-on-surface"
          style={color ? { backgroundColor: `color-mix(in srgb, ${color} 28%, var(--color-surface))` } : undefined}>
          <span className="sr-only">Service type: </span>{ticket.service_type}
        </span>}
        {context && <span>{context}</span>}
        {Number.isFinite(placed.getTime()) && <time className="ml-auto" dateTime={placed.toISOString()}><span className="sr-only">Placed </span>{placed.toLocaleTimeString([], {hour: "numeric", minute: "2-digit"})}</time>}
        </div>
      </header>
        {ticket.order_note && <p className="mx-4 mt-3 whitespace-pre-wrap rounded bg-error-container p-2 text-sm font-medium text-on-error-container">{ticket.order_note}</p>}
        <PreparationChecklist key={ticket.name + ":" + ticket.modified}>
          {(checklist) => <div className="flex-1 px-4 py-1"><KitchenDishes ticket={ticket} checklist={checklist} /></div>}
        </PreparationChecklist>
      </KitchenActions>
    </article>
  );
}

export function KitchenPage({
  posProfile,
  sound,
  printerControlsRef,
}: {
  posProfile?: string;
  sound: KitchenSoundControl;
  printerControlsRef?: (node: HTMLDivElement | null) => void;
}) {
  const call = useFrappePostCall(vunaMethods.getKitchenBoard);
  const scope = useOrderDraftStore((state) => state.scope);
  const [station, setStation] = useState("");
  const [history, setHistory] = useState(false);
  const [queue, setQueue] = useState<"prepare" | "pickup">("prepare");
  const [start, setStart] = useState(0);
  const [ticket, setTicket] = useState<string | null>(null);
  const now = useNow(15000);
  const fetcher = useCallback(
    () =>
      getKitchenBoard(call.call, {
        pos_profile: posProfile || "",
        station: station || undefined,
        history: history ? 1 : 0,
        queue,
        start,
      }),
    [call.call, posProfile, station, history, start, queue]
  );
  const result = usePolledData(
    posProfile ? `kitchen:${posProfile}:${station}:${history}:${queue}:${start}` : null,
    fetcher
  );
  let pendingTickets: string[] = [];
  let recoveryError = false;
  try {
    pendingTickets = pendingKitchenTickets(scope);
  } catch {
    recoveryError = true;
  }
  return (
    <section className="kitchen-workspace flex h-full min-h-0 flex-col overflow-y-auto p-4">
      {(result.data?.stations || [])
        .filter((row) => !station || row.name === station)
        .map((row) => (
          <StationSubscription
            key={row.name}
            name={row.name}
            refresh={result.refresh}
            onCreated={sound.onCreated}
          />
        ))}
      <header className="mb-4 flex flex-wrap items-center gap-3">
        <h2 className="mr-auto text-lg font-semibold">Kitchen</h2>
        {history && (
          <span className="text-xs text-on-surface-variant">
            Completed included
          </span>
        )}
        <div ref={printerControlsRef} className="contents" />
        <label className="text-sm">
          <span className="sr-only">Kitchen station</span>
          <select
            className="min-h-10 max-w-64 rounded-md border border-outline-variant bg-surface px-3"
            value={station}
            onChange={(event) => {
              setStation(event.target.value);
              setStart(0);
            }}
          >
            <option value="">All permitted stations</option>
            {result.data?.stations.map((row) => (
              <option key={row.name} value={row.name}>
                {row.station_name}
                {row.enabled ? "" : " (disabled)"}
                {row.ordering_paused ? " · Orders paused" : ""}
              </option>
            ))}
          </select>
        </label>
        {posProfile && (
          <AllDaySummary
            posProfile={posProfile}
            station={station}
            revision={result.data?.server_now}
          />
        )}
        <KitchenOptions
          sound={sound}
          history={history}
          canManageAvailability={Boolean(result.data?.can_manage_availability)}
          onHistoryChange={(value) => {
            setHistory(value);
            setStart(0);
          }}
        />
        <Button
          variant="ghost"
          onClick={() => void result.refresh()}
          aria-label="Refresh kitchen"
        >
          <RefreshCw className="size-4" />
        </Button>
      </header>
      <div role="group" aria-label="Kitchen queues" className="mb-4 flex flex-wrap gap-2">
        {(["prepare", "pickup"] as const).map((view) => (
          <Button key={view} size="sm" aria-pressed={!history && queue === view}
            variant={!history && queue === view ? "primary" : "ghost"}
            onClick={() => { setQueue(view); setHistory(false); setStart(0); }}>
            {view === "prepare" ? "To prepare" : `Ready for pickup${result.data?.pickup_count != null ? ` (${result.data.pickup_count})` : ""}`}
          </Button>
        ))}
      </div>
      {result.data?.stations
        .filter(
          (row) => row.ordering_paused && (!station || row.name === station)
        )
        .map((row) => (
          <div
            key={row.name}
            role="status"
            className="mb-3 rounded-md border border-outline-variant bg-surface-container p-3 text-sm"
          >
            <p className="font-semibold">
              {row.station_name} · New orders paused
            </p>
            <p>{row.availability_reason}</p>
            <p className="text-xs text-on-surface-variant">
              Existing tickets can still be prepared and served.
              {row.unavailable_until
                ? ` Resumes ${row.unavailable_until}.`
                : ""}
            </p>
          </div>
        ))}
      {recoveryError ? (
        <p role="alert" className="mb-3 text-sm text-error">
          Kitchen recovery storage could not be read. Check browser storage
          before taking another action.
        </p>
      ) : null}
      {pendingTickets.length ? (
        <div className="mb-3 rounded-lg border border-outline-variant p-3 text-sm">
          <p className="mb-2">
            Review unconfirmed kitchen actions before updating these tickets. A
            completed ticket may no longer appear on the active board.
          </p>
          <div className="flex flex-wrap gap-2">
            {pendingTickets.map((name) => (
              <Button
                key={name}
                size="sm"
                variant="ghost"
                onClick={() => setTicket(name)}
              >
                Review {name}
              </Button>
            ))}
          </div>
        </div>
      ) : null}
      {result.error ? (
        <p
          role="alert"
          className="mb-3 rounded bg-error-container p-3 text-sm text-on-error-container"
        >
          {result.error}
        </p>
      ) : null}
      {!result.data && result.isLoading ? (
        <EmptyState
          title="Loading kitchen"
          description="Fetching preparation tickets."
        />
      ) : result.data && !result.data.stations.length ? (
        <EmptyState
          title="No permitted kitchen stations"
          description="Ask a manager to configure stations or check your Branch and Kitchen Station User Permissions."
        />
      ) : result.data && !result.data.tickets.length ? (
        <EmptyState
          title={history ? "No tickets" : queue === "prepare" ? "Nothing to prepare" : "Nothing ready for pickup"}
          description={history || queue === "prepare" ? "New placed orders appear here automatically." : "Tickets appear here when all their dishes are ready."}
        />
      ) : (
        <div className={`shrink-0 gap-4 rounded-lg bg-surface-container-low p-3 ${!history && queue === "pickup" ? "grid grid-cols-[repeat(auto-fill,minmax(min(100%,19rem),1fr))] items-start" : "columns-[20rem]"}`}>
          {result.data?.tickets.map((row) => (
            <KitchenTicketCard
              key={row.name}
              ticket={row}
              showStation={!station && (result.data?.stations.length || 0) > 1}
              now={now}
              onOpen={() => setTicket(row.name)}
              onChanged={() => void result.refresh()}
            />
          ))}
        </div>
      )}
      {start > 0 || result.data?.has_more ? (
        <div className="mt-4 flex justify-end gap-2">
          <Button
            variant="ghost"
            disabled={!start}
            onClick={() => setStart((current) => Math.max(0, current - 100))}
          >
            Previous
          </Button>
          <Button
            disabled={!result.data?.has_more}
            onClick={() => setStart((current) => current + 100)}
          >
            Next 100 tickets
          </Button>
        </div>
      ) : null}
      {ticket ? (
        <KitchenTicketSheet
          key={ticket}
          name={ticket}
          onClose={() => {
            setTicket(null);
            void result.refresh();
          }}
        />
      ) : null}
    </section>
  );
}
