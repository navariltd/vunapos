import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { CalendarDays, ChevronRight, RefreshCw, Search, SlidersHorizontal } from "lucide-react";
import { useFrappeGetCall } from "frappe-react-sdk";
import { Button } from "../../components/ui/Button";
import { HistoryDialog } from "../pos/components/SubmittedInvoiceHistory";
import { useHistoryPages } from "../pos/hooks/useHistoryPages";
import { unwrapVunaResponse } from "../../services/vunaApi";
import { navigateToEntries, navigateToStock } from "./navigation";
import { StockStatus } from "./stockUi";

export type StockListKind = "requests" | "submittedRequests" | "transfers" | "drafts" | "submitted";
type Filters = { query: string; from_date: string; to_date: string; status: string; warehouse: string };
const empty: Filters = { query: "", from_date: "", to_date: "", status: "", warehouse: "" };
export type StockListRow = {
  name: string; docstatus?: number; posting_date?: string; posting_time?: string;
  transaction_date?: string; schedule_date?: string; stock_entry_type?: string;
  display_status?: string; receipt_status?: string; workflow_enabled?: boolean;
  from_warehouse?: string; to_warehouse?: string;
};
const field = "min-h-11 w-full min-w-0 rounded-lg border border-outline-variant bg-surface px-3 text-sm focus:outline-primary";
const date = (value?: string) => value ? value.slice(0, 10).split("-").reverse().join("/") : "—";
function filterLoadedStockEntries(rows: StockListRow[], filters: Pick<Filters, "query" | "from_date" | "to_date">) {
  return rows.filter(row => (!filters.query || [row.name, row.stock_entry_type].some(value => value?.toLowerCase().includes(filters.query.toLowerCase())))
    && (!filters.from_date || (row.posting_date || "") >= filters.from_date)
    && (!filters.to_date || (row.posting_date || "") <= filters.to_date));
}

export function StockTransactionList({ profile, kind }: { profile: string; kind: StockListKind }) {
  const storageKey = `vunapos:stock-list:${profile}:${kind}`;
  const [filters, setFilters] = useState<Filters>(() => {
    try { return { ...empty, ...JSON.parse(sessionStorage.getItem(storageKey) || "{}") }; } catch { return empty; }
  });
  const [query, setQuery] = useState(filters.query);
  const [draft, setDraft] = useState(filters);
  const [dialog, setDialog] = useState(false);
  const close = useCallback(() => setDialog(false), []);
  const anchor = useRef<HTMLButtonElement>(null);
  const sentinel = useRef<HTMLDivElement>(null);
  const [start, setStart] = useState(0);
  const [revision, setRevision] = useState(0);
  const manual = kind === "drafts" || kind === "submitted";
  const transit = kind === "transfers";
  const submitted = kind === "submitted" || kind === "submittedRequests";
  const apply = (next: Filters) => { setFilters(next); if (!manual) setStart(0); };
  useEffect(() => {
    const timer = setTimeout(() => {
      if (query !== filters.query) { setFilters(current => ({ ...current, query })); if (!manual) setStart(0); }
    }, 300);
    return () => clearTimeout(timer);
  }, [query, filters.query, manual]);
  useEffect(() => { try { sessionStorage.setItem(storageKey, JSON.stringify(filters)); } catch { /* Optional storage. */ } }, [storageKey, filters]);
  const serverFilters = manual ? null : filters;
  const scope = JSON.stringify([profile, kind, serverFilters, revision]);
  const args = {
    pos_profile: profile, start,
    ...(manual ? { docstatus: submitted ? 1 : 0 } : {
      query: filters.query, from_date: filters.from_date || undefined, to_date: filters.to_date || undefined,
      ...(transit ? { progress: filters.status, transit_warehouse: filters.warehouse } : { docstatus: submitted ? "1" : "0" }),
    }),
  };
  const call = useFrappeGetCall("vunapos.api.stock." + (manual ? "pos_stock_entries" : transit ? "list_transit" : "list_requests"), args, ["stock-list", scope, start], { keepPreviousData: false });
  const parsed = useMemo(() => {
    try {
      if (!call.data) return { page: null, error: "" };
      const rows = unwrapVunaResponse<StockListRow[]>(call.data);
      return { page: { invoices: rows.slice(0, 20), has_more: rows.length > 20 }, error: "" };
    } catch (error) { return { page: null, error: error instanceof Error ? error.message : "Unable to load stock transactions." }; }
  }, [call.data]);
  const { data, loadedStart } = useHistoryPages(scope, start, parsed.page);
  const error = call.error?.message || parsed.error;
  const loading = !error && (!parsed.page || loadedStart !== start);
  const rows = manual ? filterLoadedStockEntries(data?.invoices || [], filters) : data?.invoices || [];
  const more = Boolean(data?.has_more);
  useEffect(() => {
    if (!sentinel.current || loading || error || !more) return;
    const observer = new IntersectionObserver(entries => {
      if (entries.some(entry => entry.isIntersecting)) { observer.disconnect(); setStart(current => current + 20); }
    }, { rootMargin: "160px" });
    observer.observe(sentinel.current);
    return () => observer.disconnect();
  }, [loading, error, more, start]);
  const open = (name: string) => manual ? navigateToEntries(name, submitted) : navigateToStock(transit ? "transfers" : "requests", name);
  const status = (row: StockListRow) => row.receipt_status || row.display_status || (row.docstatus === 1 ? "Submitted" : "Draft");
  const count = [filters.from_date, filters.to_date, filters.status, filters.warehouse].filter(Boolean).length;
  const showFilters = () => { setDraft(filters); setDialog(true); };
  return <div className="space-y-3">
    <div className="flex min-w-0 items-center gap-2">
      <label className="flex min-h-11 min-w-0 flex-1 items-center gap-2 rounded-lg border border-outline-variant px-3 focus-within:border-primary">
        <Search size={18} className="shrink-0 text-on-surface-variant"/>
        <input aria-label={manual ? "Search loaded stock entries" : "Search transactions"} placeholder={manual ? "Search loaded stock entries…" : "Search transactions…"} value={query} onChange={event => setQuery(event.target.value)} className="min-w-0 flex-1 bg-transparent py-2 text-sm outline-none"/>
      </label>
      <Button variant="secondary" className="hidden gap-2 md:inline-flex" onClick={showFilters}><CalendarDays size={16}/>Date range</Button>
      <button ref={anchor} type="button" aria-label={`Filters${count ? ` (${count})` : ""}`} className="inline-flex min-h-11 items-center gap-2 rounded-lg border border-outline-variant px-3 text-sm" onClick={showFilters}><SlidersHorizontal size={18}/><span className="hidden sm:inline">Filters</span>{count > 0 && <span>{count}</span>}</button>
      <Button variant="ghost" aria-label="Refresh transactions" disabled={loading} onClick={() => { setStart(0); setRevision(value => value + 1); }}><RefreshCw size={18} className={loading ? "animate-spin" : ""}/></Button>
    </div>
    <p className="text-xs text-on-surface-variant">{rows.length} transactions{more ? " loaded" : ""}{manual && (filters.query || count > 0) ? " · Filters apply to loaded entries" : ""}</p>
    {error && <p role="alert" className="text-sm text-error">{error} <Button variant="secondary" onClick={() => void call.mutate()}>Retry</Button></p>}
    <div className="hidden md:block">
      <table className="w-full table-fixed text-left text-sm">
        <thead className="text-xs font-normal text-on-surface-variant"><tr>
          <th className="w-[36%] pb-3 font-normal">Transaction</th><th className="w-[20%] pb-3 font-normal">Date / time</th>
          <th className="pb-3 font-normal">{manual ? "Entry type" : transit ? "Source warehouse" : "Required by"}</th><th className="w-[20%] pb-3 font-normal">Status</th><th className="w-6"><span className="sr-only">Open</span></th>
        </tr></thead>
        <tbody>{rows.map(row => <tr key={row.name} onClick={event => { if (!(event.target as HTMLElement).closest("button")) open(row.name); }} className="cursor-pointer border-t border-outline-variant hover:bg-surface-container-low">
          <td className="py-3 pr-3"><button className="min-h-11 text-left font-medium text-primary [overflow-wrap:anywhere]" onClick={() => open(row.name)}>{row.name}</button></td>
          <td className="py-3 pr-3 tabular-nums">{date(row.posting_date || row.transaction_date)}{row.posting_time && <small className="block text-on-surface-variant">{row.posting_time.slice(0, 5)}</small>}</td>
          <td className="py-3 pr-3 [overflow-wrap:anywhere]">{manual ? row.stock_entry_type : transit ? row.from_warehouse || "See items" : date(row.schedule_date)}</td>
          <td className="py-3 [&>span]:whitespace-normal"><StockStatus compact status={status(row)} workflow={row.workflow_enabled}/></td>
          <td><button aria-label={`Open ${row.name}`} className="min-h-11" onClick={() => open(row.name)}><ChevronRight size={16}/></button></td>
        </tr>)}</tbody>
      </table>
    </div>
    <div className="divide-y divide-outline-variant md:hidden">{rows.map(row => <button key={row.name} onClick={() => open(row.name)} className="flex w-full items-center gap-2 py-4 text-left hover:bg-surface-container-low">
      <div className="min-w-0 flex-1 space-y-2">
        <p className="text-sm font-medium [overflow-wrap:anywhere]">{row.name}</p>
        {(manual || transit) && <p className="text-xs text-on-surface-variant [overflow-wrap:anywhere]">{manual ? row.stock_entry_type : row.from_warehouse || "See items"}</p>}
        <div className="flex flex-wrap items-center justify-between gap-2 [&>span]:whitespace-normal"><span className="text-xs tabular-nums text-on-surface-variant">{date(row.posting_date || row.transaction_date)}{row.posting_time ? ` · ${row.posting_time.slice(0, 5)}` : ""}</span><StockStatus compact status={status(row)} workflow={row.workflow_enabled}/></div>
      </div><ChevronRight size={16} className="shrink-0 text-on-surface-variant"/>
    </button>)}</div>
    {!rows.length && !loading && !error && <p className="py-8 text-center text-sm text-on-surface-variant">No transactions match these filters.</p>}
    {loading && <p role="status" className="py-4 text-center text-sm text-on-surface-variant">Loading stock transactions…</p>}
    <div ref={sentinel} className="h-1" aria-hidden="true"/>
    {dialog && <HistoryDialog title="Filters" anchor={anchor} onClose={close} onClear={() => setDraft({ ...empty, query: filters.query })}>
      <div className="space-y-4">
        <div className="grid grid-cols-2 gap-2">{(["from_date", "to_date"] as const).map(key => <label key={key} className="space-y-1 text-xs text-on-surface-variant">{key === "from_date" ? "From date" : "To date"}<input type="date" className={field} value={draft[key]} onChange={event => setDraft(current => ({ ...current, [key]: event.target.value }))}/></label>)}</div>
        {transit && <>
          <label className="block space-y-1 text-sm">Receipt status<select className={field} value={draft.status} onChange={event => setDraft(current => ({ ...current, status: event.target.value }))}><option value="">All</option><option value="unreceived">Not received</option><option value="partial">Partially received</option><option value="received">Received</option></select></label>
          <label className="block space-y-1 text-sm">Transit warehouse<input className={field} value={draft.warehouse} onChange={event => setDraft(current => ({ ...current, warehouse: event.target.value }))}/></label>
        </>}
        {manual && <p className="text-xs text-on-surface-variant">Filters apply to loaded stock entries. More entries load as you scroll.</p>}
        <Button className="w-full" disabled={!!(draft.from_date && draft.to_date && draft.from_date > draft.to_date)} onClick={() => { apply(draft); close(); }}>Apply</Button>
      </div>
    </HistoryDialog>}
  </div>;
}
