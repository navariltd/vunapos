import { useEffect, useMemo, useRef, useState } from "react";
import { useFrappeGetCall } from "frappe-react-sdk";
import { Plus, SlidersHorizontal } from "lucide-react";
import { Button } from "../../components/ui/Button";
import { HistoryDialog } from "../pos/components/SubmittedInvoiceHistory";
import { useConnectivityStore } from "../../lib/stores/connectivityStore";
import { unwrapVunaResponse } from "../../services/vunaApi";
import { useHistoryPages } from "../pos/hooks/useHistoryPages";
import { StockStatus } from "../stock/stockUi";
import { ReturnSourcePicker } from "./ReturnSourcePicker";
import { ReturnRequests } from "./ReturnRequests";

type Row = {
  name: string;
  status: string;
  initiation_date: string;
  return_context: "Customer" | "Depot";
  customer?: string;
  vunapos_return_source_type: string;
  vunapos_return_source: string;
};
const api = "vunapos.api.return_requests.";
export function ReturnHistory({ profile }: { profile: string }) {
  const cap = useFrappeGetCall(api + "capabilities", { pos_profile: profile });
  let contexts: ("Customer" | "Depot")[] = [];
  try {
    if (cap.data) {
      const value = unwrapVunaResponse<{ customer: boolean; depot: boolean }>(
        cap.data,
      );
      contexts = [
        ...(value.customer ? ["Customer" as const] : []),
        ...(value.depot ? ["Depot" as const] : []),
      ];
    }
  } catch {
    /* Optional integration. */
  }
  if (cap.isLoading)
    return (
      <p role="status" className="p-4">
        Loading return requests…
      </p>
    );
  if (!contexts.length)
    return (
      <p role="alert" className="p-4">
        Return requests are unavailable for this profile.
        <Button variant="ghost" onClick={() => void cap.mutate()}>
          Retry
        </Button>
      </p>
    );
  return <History key={profile} profile={profile} contexts={contexts} />;
}
function History({
  profile,
  contexts,
}: {
  profile: string;
  contexts: ("Customer" | "Depot")[];
}) {
  const online = useConnectivityStore((state) => state.state === "reachable");
  const [status, setStatus] = useState("all"),
    [query, setQuery] = useState(""),
    [search, setSearch] = useState("");
  const [filterOpen, setFilterOpen] = useState(false);
  const [draftStatus, setDraftStatus] = useState("all");
  const filterAnchor = useRef<HTMLButtonElement>(null);
  const [start, setStart] = useState(0);
  const [selected, setSelected] = useState<Row | null>(null);
  const [creating, setCreating] = useState(false);
  const sentinel = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const timer = setTimeout(() => {
      setSearch(query);
      setStart(0);
    }, 300);
    return () => clearTimeout(timer);
  }, [query]);
  const scope = JSON.stringify([profile, status, search]);
  const call = useFrappeGetCall(
    api + "history",
    { pos_profile: profile, docstatus: status, query: search, start },
    ["return-history", scope, start],
    { keepPreviousData: false },
  );
  const parsed = useMemo(() => {
    try {
      const rows = call.data ? unwrapVunaResponse<Row[]>(call.data) : null;
      return {
        page: rows
          ? { invoices: rows.slice(0, 20), has_more: rows.length > 20 }
          : null,
        error: "",
      };
    } catch (e) {
      return {
        page: null,
        error: e instanceof Error ? e.message : "Unable to load requests.",
      };
    }
  }, [call.data]);
  const { data, loadedStart } = useHistoryPages(scope, start, parsed.page);
  const error = call.error?.message || parsed.error;
  const loading = !error && (!parsed.page || loadedStart !== start);
  useEffect(() => {
    if (!sentinel.current || selected || loading || error || !data?.has_more)
      return;
    const observer = new IntersectionObserver(
      (entries) => {
        if (entries.some((entry) => entry.isIntersecting)) {
          observer.disconnect();
          setStart((value) => value + 20);
        }
      },
      { rootMargin: "100px" },
    );
    observer.observe(sentinel.current);
    return () => observer.disconnect();
  }, [selected, loading, error, data?.has_more, start]);
  return (
    <section className="retail-theme stock-list-page h-full min-h-0 overflow-y-auto bg-surface p-4 text-on-surface">
      <div className="mx-auto max-w-6xl space-y-4">
        <header className="flex items-center justify-between gap-3">
          <h1 className="text-lg font-semibold">Return Requests</h1>
          <Button
            disabled={!online}
            className="gap-2"
            onClick={() => setCreating(true)}
          >
            <Plus size={16} />
            <span className="hidden sm:inline">New return request</span>
            <span className="sm:hidden">New</span>
          </Button>
        </header>
        <div className="flex items-center gap-2">
          <input
            aria-label="Search return requests"
            placeholder="Request, customer or source…"
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            className="min-h-11 min-w-0 flex-1 rounded-lg border border-outline-variant bg-surface px-3"
          />
          <button
            ref={filterAnchor}
            aria-label="Return request filters"
            aria-expanded={filterOpen}
            className="flex min-h-11 items-center gap-2 rounded-lg border border-outline-variant px-3 text-sm"
            onClick={() => {
              setDraftStatus(status);
              setFilterOpen(true);
            }}
          >
            <SlidersHorizontal size={16} />
            <span className="hidden sm:inline">Filters</span>
            {status !== "all" && <span className="text-primary">1</span>}
          </button>
        </div>
        {filterOpen && (
          <HistoryDialog
            title="Filters"
            anchor={filterAnchor}
            onClose={() => setFilterOpen(false)}
            onClear={() => setDraftStatus("all")}
          >
            <div className="space-y-4">
              <label className="block text-sm">
                Status
                <select
                  aria-label="Status"
                  value={draftStatus}
                  onChange={(event) => setDraftStatus(event.target.value)}
                  className="mt-2 min-h-11 w-full rounded-lg border border-outline-variant bg-surface px-3"
                >
                  <option value="all" disabled>Select status</option>
                  <option value="0">Draft</option>
                  <option value="1">Submitted</option>
                  <option value="2">Cancelled</option>
                </select>
              </label>
              <Button
                className="w-full"
                onClick={() => {
                  setStatus(draftStatus);
                  setStart(0);
                  setFilterOpen(false);
                }}
              >
                Apply
              </Button>
            </div>
          </HistoryDialog>
        )}
        {error && (
          <p role="alert">
            {error}
            <Button variant="ghost" onClick={() => void call.mutate()}>
              Retry
            </Button>
          </p>
        )}
        <div>
          <div className="hidden grid-cols-[minmax(0,2fr)_minmax(0,1.4fr)_8rem_7rem] gap-3 border-b border-outline-variant py-2 text-xs text-on-surface-variant md:grid">
            <span>Request / Customer</span>
            <span>Source document</span>
            <span>Date</span>
            <span>Status</span>
          </div>
          {data?.invoices.map((row) => (
            <button
              key={row.name}
              disabled={!online}
              onClick={() => setSelected(row)}
              className="grid min-h-14 w-full grid-cols-[minmax(0,1fr)_auto] items-center gap-3 border-b border-outline-variant py-3 text-left hover:bg-surface-container-low md:grid-cols-[minmax(0,2fr)_minmax(0,1.4fr)_8rem_7rem]"
            >
              <span className="min-w-0 [overflow-wrap:anywhere]">
                <span className="block font-medium">{row.name}</span>
                <span className="text-sm text-on-surface-variant">
                  {row.customer || row.return_context}
                  <span className="md:hidden">
                    {" "}
                    · {row.vunapos_return_source}
                    <br />
                    {row.initiation_date
                      ?.slice(0, 10)
                      .split("-")
                      .reverse()
                      .join("/")}
                  </span>
                </span>
              </span>
              <span className="hidden min-w-0 break-words text-sm md:block">
                {row.vunapos_return_source}
              </span>
              <span className="hidden text-sm text-on-surface-variant md:block">
                {row.initiation_date
                  ?.slice(0, 10)
                  .split("-")
                  .reverse()
                  .join("/")}
              </span>
              <span>
                <StockStatus status={row.status} />
              </span>
            </button>
          ))}
        </div>
        {!loading && !error && !data?.invoices.length && (
          <p>No return requests.</p>
        )}
        {loading && <p role="status">Loading requests…</p>}
        <div ref={sentinel} />
        {selected && (
          <ReturnRequests
            posProfile={profile}
            context={selected.return_context}
            sourceDoctype={selected.vunapos_return_source_type}
            sourceName={selected.vunapos_return_source}
            online={online}
            initialName={selected.name}
            onClose={() => {
              setSelected(null);
              void call.mutate();
            }}
          />
        )}
        {creating && (
          <ReturnSourcePicker
            profile={profile}
            contexts={contexts}
            onClose={() => {
              setCreating(false);
              void call.mutate();
            }}
          />
        )}
      </div>
    </section>
  );
}
