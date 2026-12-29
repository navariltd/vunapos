import { useEffect, useMemo, useRef, useState } from "react";
import { useFrappeGetCall } from "frappe-react-sdk";
import { Button } from "../../components/ui/Button";
import { ScrollableTabs } from "../../components/ui/ScrollableTabs";
import { useConnectivityStore } from "../../lib/stores/connectivityStore";
import { unwrapVunaResponse } from "../../services/vunaApi";
import { useHistoryPages } from "../pos/hooks/useHistoryPages";
import { ReturnDocument } from "./ReturnDocument";
import { ReturnRequests } from "./ReturnRequests";
type Context = "Customer" | "Depot";
type Source = {
  name: string;
  doctype: string;
  posting_date: string;
  customer?: string;
  customer_name?: string;
};
export function ReturnSourcePicker({
  profile,
  contexts,
  onClose,
}: {
  profile: string;
  contexts: Context[];
  onClose: () => void;
}) {
  const [context, setContext] = useState<Context>(contexts[0]);
  const [query, setQuery] = useState(""),
    [search, setSearch] = useState("");
  const [start, setStart] = useState(0),
    [selected, setSelected] = useState<Source | null>(null);
  const sentinel = useRef<HTMLDivElement>(null);
  const online = useConnectivityStore((state) => state.state === "reachable");
  useEffect(() => {
    const timer = setTimeout(() => {
      setSearch(query);
      setStart(0);
    }, 300);
    return () => clearTimeout(timer);
  }, [query]);
  const scope = JSON.stringify([profile, context, search]);
  const call = useFrappeGetCall(
    "vunapos.api.return_requests.sources",
    { pos_profile: profile, context, query: search, start },
    ["return-sources", scope, start],
    { keepPreviousData: false },
  );
  const parsed = useMemo(() => {
    try {
      const rows = call.data ? unwrapVunaResponse<Source[]>(call.data) : null;
      return {
        page: rows
          ? { invoices: rows.slice(0, 20), has_more: rows.length > 20 }
          : null,
        error: "",
      };
    } catch (e) {
      return {
        page: null,
        error:
          e instanceof Error ? e.message : "Unable to load source documents.",
      };
    }
  }, [call.data]);
  const { data, loadedStart } = useHistoryPages(scope, start, parsed.page);
  const error = call.error?.message || parsed.error,
    loading = !error && (!parsed.page || loadedStart !== start);
  useEffect(() => {
    if (
      !sentinel.current ||
      selected ||
      loading ||
      error ||
      !data?.has_more ||
      !online
    )
      return;
    const observer = new IntersectionObserver(
      (entries) => {
        if (entries.some((entry) => entry.isIntersecting)) {
          observer.disconnect();
          setStart((v) => v + 20);
        }
      },
      { rootMargin: "100px" },
    );
    observer.observe(sentinel.current);
    return () => observer.disconnect();
  }, [selected, loading, error, data?.has_more, start, online]);
  if (selected)
    return (
      <ReturnRequests
        key={selected.name}
        posProfile={profile}
        context={context}
        sourceDoctype={selected.doctype}
        sourceName={selected.name}
        online={online}
        startCreate
        onClose={onClose}
      />
    );
  return (
    <ReturnDocument
      title="New return request"
      source="Select source document"
      busy={false}
      onBack={onClose}
    >
      {contexts.length > 1 && (
        <ScrollableTabs
          label="Return type"
          active={context}
          tabs={contexts.map((id) => ({
            id,
            label: id === "Customer" ? "Customer return" : "Depot return",
          }))}
          onSelect={(value) => {
            setContext(value as Context);
            setStart(0);
            setQuery("");
            setSearch("");
          }}
        />
      )}
      <input
        aria-label="Search source documents"
        placeholder={
          context === "Customer"
            ? "Search invoice or customer…"
            : "Search received stock entries…"
        }
        value={query}
        onChange={(event) => setQuery(event.target.value)}
        className="min-h-11 w-full rounded-lg border border-outline-variant bg-surface px-3"
      />
      {!online && <p role="status">Reconnect to select a source document.</p>}
      {error && (
        <p role="alert">
          {error}
          <Button variant="ghost" onClick={() => void call.mutate()}>
            Retry
          </Button>
        </p>
      )}
      <div>
        {data?.invoices.map((row) => (
          <button
            key={row.name}
            disabled={!online}
            onClick={() => setSelected(row)}
            className="flex min-h-14 w-full justify-between gap-3 border-b border-outline-variant py-3 text-left hover:bg-surface-container-low"
          >
            <span className="min-w-0 [overflow-wrap:anywhere]">
              <span className="block font-medium">{row.name}</span>
              <span className="text-sm text-on-surface-variant">
                {row.customer_name || row.customer || "Received stock"}
              </span>
            </span>
            <span className="text-sm text-on-surface-variant">
              {row.posting_date?.slice(0, 10).split("-").reverse().join("/")}
            </span>
          </button>
        ))}
      </div>
      {loading ? (
        <p role="status">Loading source documents…</p>
      ) : !error && !data?.invoices.length ? (
        <p>No eligible source documents.</p>
      ) : null}
      <div ref={sentinel} />
    </ReturnDocument>
  );
}
