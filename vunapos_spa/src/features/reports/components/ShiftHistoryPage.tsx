import { useCallback, useEffect, useRef, useState } from "react";
import { AlertCircle, FileText, RefreshCw, Search, WifiOff } from "lucide-react";
import { useFrappePostCall } from "frappe-react-sdk";

import { Button } from "../../../components/ui/Button";
import {
  extractFrappeErrorMessage,
  listMyShiftClosings,
  vunaMethods,
} from "../../../services/vunaApi";
import { useConnectivity } from "../../pos/hooks/useConnectivity";
import { formatTimestamp } from "../reportDefinitions";
import { fromDatetimeLocalInput, toDatetimeLocalInput } from "../reportFilters";
import type { ShiftHistoryItemDTO } from "../types";

type ShiftHistoryPageProps = {
  user?: string | null;
  canLookupOtherSlips: boolean;
  onOpenShiftSlip: (posClosingEntry: string) => void;
};

type HistoryState = {
  userKey: string;
  items: ShiftHistoryItemDTO[];
  nextCursor: string | null;
  loading: boolean;
  error: string | null;
};

export function ShiftHistoryPage({
  user,
  canLookupOtherSlips,
  onOpenShiftSlip,
}: ShiftHistoryPageProps) {
  const { isReachable } = useConnectivity();
  const listCall = useFrappePostCall<unknown>(vunaMethods.listMyShiftClosings);
  const userKey = user || "";

  const [state, setState] = useState<HistoryState>({
    userKey: "",
    items: [],
    nextCursor: null,
    loading: false,
    error: null,
  });
  const [fromDatetime, setFromDatetime] = useState("");
  const [toDatetime, setToDatetime] = useState("");
  const [lookupId, setLookupId] = useState("");
  const requestSeq = useRef(0);

  const fetchHistory = useCallback(
    async (cursor: string | null, append: boolean) => {
      if (!isReachable || (typeof navigator !== "undefined" && navigator.onLine === false)) {
        setState((prev) => ({
          ...prev,
          userKey,
          loading: false,
          error: "Live server connection is required to view shift history.",
        }));
        return;
      }
      const seq = ++requestSeq.current;
      setState((prev) => ({
        userKey,
        items: prev.userKey === userKey && append ? prev.items : [],
        nextCursor: prev.userKey === userKey && append ? prev.nextCursor : null,
        loading: true,
        error: null,
      }));
      try {
        const page = await listMyShiftClosings(listCall.call, {
          from_datetime: fromDatetime || undefined,
          to_datetime: toDatetime || undefined,
          cursor,
          page_size: 20,
        });
        if (seq !== requestSeq.current) return;
        setState((prev) => ({
          userKey,
          items:
            prev.userKey === userKey && append
              ? [...prev.items, ...page.items]
              : page.items,
          nextCursor: page.next_cursor,
          loading: false,
          error: null,
        }));
      } catch (err) {
        if (seq !== requestSeq.current) return;
        setState((prev) => ({
          userKey,
          items: prev.userKey === userKey && append ? prev.items : [],
          nextCursor: null,
          loading: false,
          error: extractFrappeErrorMessage(err, "Unable to load shift history."),
        }));
      }
    },
    [fromDatetime, isReachable, listCall.call, toDatetime, userKey],
  );

  // Load initial page automatically when user identity becomes available or changes.
  useEffect(() => {
    let cancelled = false;
    const seq = ++requestSeq.current;
    if (!userKey || !isReachable) return () => { cancelled = true; };

    void listMyShiftClosings(listCall.call, { page_size: 20 })
      .then((page) => {
        if (cancelled || seq !== requestSeq.current) return;
        setState({
          userKey,
          items: page.items,
          nextCursor: page.next_cursor,
          loading: false,
          error: null,
        });
      })
      .catch((err) => {
        if (cancelled || seq !== requestSeq.current) return;
        setState({
          userKey,
          items: [],
          nextCursor: null,
          loading: false,
          error: extractFrappeErrorMessage(err, "Unable to load shift history."),
        });
      });

    return () => {
      cancelled = true;
    };
  }, [isReachable, listCall.call, userKey]);

  const active = Boolean(userKey) && state.userKey === userKey;
  const items = active ? state.items : [];
  const nextCursor = active ? state.nextCursor : null;
  const loading = Boolean(userKey && isReachable) && (active ? state.loading : true);
  const error = active ? state.error : null;

  function handleManagerLookup(event: React.FormEvent) {
    event.preventDefault();
    const trimmed = lookupId.trim();
    if (!trimmed) return;
    onOpenShiftSlip(trimmed);
  }

  return (
    <section className="h-full overflow-y-auto overscroll-contain p-4 pb-24 sm:p-6 lg:pb-6">
      <div className="mx-auto max-w-5xl space-y-4">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <h1 className="text-xl font-semibold text-on-surface">My Shift History</h1>
            <p className="mt-0.5 text-xs text-on-surface-variant">
              Your submitted Restaurant POS Closing Entries ({user || "current user"}).
              Historical finances are saved closing values; restaurant activity on slips
              is read live.
            </p>
          </div>
          <Button
            size="sm"
            variant="secondary"
            disabled={loading || !isReachable}
            onClick={() => void fetchHistory(null, false)}
          >
            <RefreshCw className="mr-1.5 size-3.5" />
            Refresh
          </Button>
        </div>

        {!isReachable ? (
          <div
            role="alert"
            className="flex items-center gap-2 rounded-md border border-error bg-error-container p-3 text-xs text-on-error-container"
          >
            <WifiOff className="size-4 shrink-0" />
            <span>Live connection is required to view or reprint shift slips.</span>
          </div>
        ) : null}

        {canLookupOtherSlips ? (
          <form
            onSubmit={handleManagerLookup}
            className="rounded-lg border border-outline-variant bg-surface-container-low p-4"
          >
            <h2 className="text-sm font-semibold text-on-surface">
              Manager Shift Slip Lookup
            </h2>
            <p className="mt-0.5 text-xs text-on-surface-variant">
              Open or reprint another staff member&apos;s submitted shift slip by POS
              Closing Entry ID (or click &ldquo;View slip&rdquo; from Restaurant Shift
              Summary).
            </p>
            <div className="mt-3 flex flex-wrap gap-2">
              <input
                type="text"
                aria-label="POS Closing Entry ID"
                placeholder="e.g. POS-CLO-2026-00001"
                value={lookupId}
                onChange={(e) => setLookupId(e.target.value)}
                className="min-w-[240px] flex-1 rounded-md border border-outline-variant bg-surface px-3 py-1.5 text-sm text-on-surface"
              />
              <Button
                type="submit"
                size="sm"
                variant="secondary"
                disabled={!lookupId.trim() || !isReachable}
              >
                <Search className="mr-1.5 size-3.5" />
                Open Slip
              </Button>
            </div>
          </form>
        ) : null}

        <div className="grid gap-3 rounded-lg border border-outline-variant bg-surface-container-low p-4 sm:grid-cols-[1fr_1fr_auto] sm:items-end">
          <label className="block text-xs">
            <span className="font-medium text-on-surface-variant">
              Closed From (optional)
            </span>
            <input
              type="datetime-local"
              value={toDatetimeLocalInput(fromDatetime)}
              onChange={(e) => setFromDatetime(fromDatetimeLocalInput(e.target.value))}
              className="mt-1 block w-full rounded-md border border-outline-variant bg-surface px-2.5 py-1.5 text-sm text-on-surface"
            />
          </label>
          <label className="block text-xs">
            <span className="font-medium text-on-surface-variant">
              Closed Before (optional)
            </span>
            <input
              type="datetime-local"
              value={toDatetimeLocalInput(toDatetime)}
              onChange={(e) => setToDatetime(fromDatetimeLocalInput(e.target.value))}
              className="mt-1 block w-full rounded-md border border-outline-variant bg-surface px-2.5 py-1.5 text-sm text-on-surface"
            />
          </label>
          <Button
            size="sm"
            disabled={loading || !isReachable}
            onClick={() => void fetchHistory(null, false)}
          >
            Apply Filter
          </Button>
        </div>

        {error ? (
          <div
            role="alert"
            className="flex items-start gap-2 rounded-md border border-error bg-error-container p-3 text-sm text-on-error-container"
          >
            <AlertCircle className="mt-0.5 size-4 shrink-0" />
            <span>{error}</span>
          </div>
        ) : null}

        {loading && items.length === 0 ? (
          <div className="rounded-lg border border-outline-variant bg-surface-container-low p-8 text-center text-sm text-on-surface-variant">
            Loading your shift history...
          </div>
        ) : items.length === 0 ? (
          <div className="rounded-lg border border-outline-variant bg-surface-container-low p-8 text-center text-sm text-on-surface-variant">
            No submitted Restaurant shift closings found for your account.
          </div>
        ) : (
          <div className="overflow-x-auto rounded-lg border border-outline-variant bg-surface-container-low">
            <table className="w-full min-w-[640px] border-collapse text-left text-sm">
              <thead className="border-b border-outline-variant bg-surface text-xs text-on-surface-variant">
                <tr>
                  <th className="px-3 py-2.5 font-medium">Closing Entry</th>
                  <th className="px-3 py-2.5 font-medium">POS Profile / Location</th>
                  <th className="px-3 py-2.5 font-medium">Shift Start</th>
                  <th className="px-3 py-2.5 font-medium">Shift End</th>
                  <th className="px-3 py-2.5 text-right font-medium">Slip</th>
                </tr>
              </thead>
              <tbody>
                {items.map((item) => (
                  <tr
                    key={item.pos_closing_entry}
                    className="border-b border-outline-variant last:border-b-0 hover:bg-surface-container-high/50"
                  >
                    <td className="px-3 py-2.5 font-mono text-xs font-medium text-on-surface">
                      {item.pos_closing_entry}
                    </td>
                    <td className="px-3 py-2.5">
                      <p className="font-medium text-on-surface">{item.pos_profile}</p>
                      <p className="text-xs text-on-surface-variant">
                        {item.restaurant} · {item.branch}
                      </p>
                    </td>
                    <td className="px-3 py-2.5 text-xs text-on-surface-variant">
                      {formatTimestamp(item.shift_start)}
                    </td>
                    <td className="px-3 py-2.5 text-xs text-on-surface-variant">
                      {formatTimestamp(item.shift_end)}
                    </td>
                    <td className="px-3 py-2.5 text-right">
                      <Button
                        size="sm"
                        variant="ghost"
                        onClick={() => onOpenShiftSlip(item.pos_closing_entry)}
                      >
                        <FileText className="mr-1 size-3.5" />
                        View / Print
                      </Button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}

        {nextCursor ? (
          <div className="flex justify-center">
            <Button
              size="sm"
              variant="secondary"
              disabled={loading || !isReachable}
              onClick={() => void fetchHistory(nextCursor, true)}
            >
              {loading ? "Loading more..." : "Load more shifts"}
            </Button>
          </div>
        ) : null}
      </div>
    </section>
  );
}
