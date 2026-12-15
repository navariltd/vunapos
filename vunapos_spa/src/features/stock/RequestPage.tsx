import { useEffect, useRef, useState } from "react";
import { useFrappePostCall } from "frappe-react-sdk";
import { X } from "lucide-react";
import { StockItemCode } from "./StockItemCode";
import { stockFieldClass } from "./stockFormatting";
import { ItemSearch } from "../pos/components/ItemSearch";
import { BarcodeScannerDialog } from "../pos/components/BarcodeScannerDialog";
import { Button } from "../../components/ui/Button";
import { ConfirmDialog } from "../../components/ui/ConfirmDialog";
import { unwrapVunaResponse } from "../../services/vunaApi";
import { useConnectivityStore } from "../../lib/stores/connectivityStore";
import {
  addRequestLine,
  requestUnitRate,
  clearRequestDraft,
  requestDraftScope,
  loadRequestDraft,
  newRequestDraft,
  saveRequestDraft,
  type RequestDraft,
} from "./requestDraft";
import { stockMethods, type StockItem, type StockResult } from "./types";
import { navigateToStock } from "./navigation";

export function StockResultNotice({
  result,
  onWorkflowAction,
  busy,
}: {
  result: StockResult;
  onWorkflowAction?: (action: string) => void;
  busy?: boolean;
}) {
  return (
    <div
      role="status"
      className="rounded-md border border-primary bg-primary/5 p-3 text-sm"
    >
      <p className="font-medium">
        {result.doctype} {result.name}{" "}
        {result.is_held
          ? "held"
          : result.docstatus === 1
            ? "submitted"
            : result.docstatus === 2
              ? "cancelled"
              : "saved as draft"}
        .
      </p>
      {result.is_held ? (
        <p>Resume it from Held requests when you are ready.</p>
      ) : result.inspection_required && result.docstatus === 0 ? (
        <p>
          Quality Inspection is required. Open this draft receipt from Receipts
          to complete its inspections before submission.
        </p>
      ) : result.workflow ? (
        <div className="mt-2 space-y-2">
          <p>
            Workflow: <strong>{result.workflow.state}</strong>
          </p>
          {result.workflow.actions.length && onWorkflowAction ? (
            <div className="flex flex-wrap gap-2">
              {result.workflow.actions.map((row) => (
                <Button
                  key={row.action}
                  disabled={busy}
                  onClick={() => onWorkflowAction(row.action)}
                  title={`Move to ${row.next_state}`}
                >
                  {row.action}
                </Button>
              ))}
            </div>
          ) : result.docstatus === 0 ? (
            <p>No workflow actions are available to you at this stage.</p>
          ) : null}
        </div>
      ) : result.docstatus === 0 ? (
        <p>
          {result.doctype === "Material Request" ? "Review the available actions in POS." : "Complete approval or submission in Desk."}{" "}
          {result.doctype === "Stock Entry"
            ? "Stock has not yet been received."
            : "The request is not yet ready for fulfillment."}
        </p>
      ) : null}
      {result.doctype === "Material Request" && <Button onClick={() => navigateToStock("requests", result.name)}>View request in POS</Button>}{" "}
      <a
        className="mt-1 inline-block underline"
        href={`/desk/${
          result.doctype === "Stock Entry" ? "stock-entry" : "material-request"
        }/${encodeURIComponent(result.name)}`}
        target="_blank"
        rel="noreferrer"
      >
        Open in Desk
      </a>
    </div>
  );
}

export function RequestPage({
  profile,
  warehouse,
  workflow,
  user,
  atTop,
  requestName,
  fromStock = false,
}: {
  profile: string;
  warehouse: string;
  workflow?: string | null;
  user: string;
  atTop: boolean;
  requestName?: string;
  fromStock?: boolean;
}) {
  const scope = requestDraftScope(user, profile, warehouse, requestName);
  const { call: loadDraft } = useFrappePostCall(stockMethods.requestDraft);
  const { call: loadCatalogue } = useFrappePostCall(stockMethods.catalogue);
  const { call: scanRequestItem } = useFrappePostCall(
    stockMethods.scanRequestItem,
  );
  const { call: applyWorkflowAction } = useFrappePostCall(
    stockMethods.requestWorkflowAction,
  );
  const create = useFrappePostCall(stockMethods.createRequest);
  const { call: listHeld } = useFrappePostCall(stockMethods.heldRequests);
  const { call: loadHeld } = useFrappePostCall(stockMethods.heldRequest);
  const [held, setHeld] = useState<Array<{ name: string }>>([]);
  const [draft, setDraft] = useState(() => loadRequestDraft(scope));
  const [recovering, setRecovering] = useState(Boolean(requestName));
  const [recoveryError, setRecoveryError] = useState("");
  const [recoveryRetry, setRecoveryRetry] = useState(0);
  const recoveryLoaded = useRef(false);
  const [query, setQuery] = useState("");
  const [picker, setPicker] = useState(false);
  const [active, setActive] = useState(-1);
  const [loadedQuery, setLoadedQuery] = useState<string | null>(null);
  const [scannerOpen, setScannerOpen] = useState(false);
  const [pendingScans, setPendingScans] = useState(0);
  const scansInFlight = useRef(0);
  const [items, setItems] = useState<StockItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [clear, setClear] = useState(false);
  const [error, setError] = useState("");
  const [result, setResult] = useState<StockResult | null>(null);
  const running = useRef(false);
  const online = useConnectivityStore((s) => s.state === "reachable");
  useEffect(() => {
    if (!requestName || !online || recoveryLoaded.current) return;
    let cancelled = false;
    void loadDraft({ pos_profile: profile, name: requestName })
      .then((response) => {
        const recovered =
          unwrapVunaResponse<Omit<RequestDraft, "key">>(response);
        if (cancelled) return;
        setDraft((current) =>
          current.name === requestName
            ? {
                ...current,
                workflow: recovered.workflow,
                submitAllowed: recovered.submitAllowed,
              }
            : { ...newRequestDraft(), ...recovered },
        );
        recoveryLoaded.current = true;
        setRecoveryError("");
        setRecovering(false);
      })
      .catch((cause: unknown) => {
        if (!cancelled)
          setRecoveryError(
            cause instanceof Error
              ? cause.message
              : "Unable to restore this request for editing.",
          );
      });
    return () => {
      cancelled = true;
    };
  }, [loadDraft, requestName, profile, online, recoveryRetry]);
  useEffect(() => {
    let cancelled = false;
    if (online)
      void listHeld({ pos_profile: profile })
        .then((value) => {
          if (!cancelled)
            setHeld(unwrapVunaResponse<Array<{ name: string }>>(value));
        })
        .catch((cause: unknown) => {
          if (!cancelled)
            setError(
              cause instanceof Error
                ? cause.message
                : "Unable to load held requests.",
            );
        });
    return () => {
      cancelled = true;
    };
  }, [listHeld, profile, online, result]);
  useEffect(() => {
    saveRequestDraft(scope, draft);
  }, [scope, draft]);
  useEffect(() => {
    let cancelled = false;
    if (!picker || !online) return;
    const timer = window.setTimeout(() => {
      setLoading(true);
      void loadCatalogue({ pos_profile: profile, query })
        .then((value) => {
          if (!cancelled) {
            setItems(unwrapVunaResponse<StockItem[]>(value));
            setLoadedQuery(query);
            setError("");
          }
        })
        .catch((cause: unknown) => {
          if (!cancelled)
            setError(
              cause instanceof Error
                ? cause.message
                : "Unable to load request items.",
            );
        })
        .finally(() => {
          if (!cancelled) setLoading(false);
        });
    }, 250);
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [loadCatalogue, profile, query, picker, online]);
  const options = loadedQuery === query ? items : [];
  const add = (item: StockItem) => {
    if (running.current) return;
    setDraft((current) => ({
      ...current,
      lines: addRequestLine(current.lines, item, atTop),
    }));
    setQuery("");
    setActive(-1);
    setPicker(false);
    setResult(null);
  };
  const money = (n: number | null) =>
    n == null
      ? "—"
      : n.toLocaleString(undefined, {
          minimumFractionDigits: 2,
          maximumFractionDigits: 2,
        });
  const invalid =
    !draft.lines.length ||
    draft.lines.some((row) => !Number.isFinite(row.qty) || row.qty <= 0) ||
    !draft.requiredBy;
  const save = async (hold = false) => {
    if (
      recovering ||
      running.current ||
      scansInFlight.current ||
      invalid ||
      !online
    )
      return;
    running.current = true;
    setBusy(true);
    setError("");
    try {
      const saved = unwrapVunaResponse<StockResult>(
        await create.call({
          pos_profile: profile,
          request_key: draft.key,
          required_by: draft.requiredBy,
          notes: draft.notes,
          hold,
          draft_name: draft.name,
          draft_modified: draft.modified,
          items: draft.lines.map((row) => ({
            item_code: row.item.item_code,
            qty: row.qty,
            uom: row.uom,
          })),
        }),
      );
      setResult(saved);
      const cleared = newRequestDraft();
      setDraft(cleared);
      if (requestName || fromStock) {
        saveRequestDraft(scope, cleared);
        navigateToStock("requests", saved.name);
      }
    } catch (cause) {
      setError(
        cause instanceof Error
          ? cause.message
          : "Request could not be confirmed. Retry without changing its items.",
      );
    } finally {
      running.current = false;
      setBusy(false);
    }
  };
  const scan = async (barcode: string) => {
    if (!barcode.trim() || running.current) return;
    if (!online) {
      setError("Barcode scanning requires a connection.");
      return;
    }
    scansInFlight.current += 1;
    setPendingScans(scansInFlight.current);
    setError("");
    try {
      const scanned = unwrapVunaResponse<{
        item: StockItem;
        uom?: string | null;
      }>(
        await scanRequestItem({
          pos_profile: profile,
          barcode: barcode.trim(),
        }),
      );
      setDraft((current) => ({
        ...current,
        lines: addRequestLine(current.lines, scanned.item, atTop, scanned.uom),
      }));
      setResult(null);
      setQuery("");
      setPicker(false);
      setActive(-1);
    } catch (cause) {
      setError(
        cause instanceof Error
          ? cause.message
          : "Unable to find this barcode. Your request has not changed.",
      );
    } finally {
      scansInFlight.current -= 1;
      setPendingScans(scansInFlight.current);
    }
  };
  const resume = async (name: string) => {
    if (!name || running.current || scansInFlight.current) return;
    running.current = true;
    setBusy(true);
    setError("");
    try {
      const value = unwrapVunaResponse<Omit<RequestDraft, "key">>(
        await loadHeld({ pos_profile: profile, name }),
      );
      setDraft({ ...newRequestDraft(), ...value });
      setResult(null);
    } catch (cause) {
      setError(
        cause instanceof Error
          ? cause.message
          : "Unable to resume this request.",
      );
    } finally {
      running.current = false;
      setBusy(false);
    }
  };
  const advanceWorkflow = async (action: string) => {
    if (
      !result?.modified ||
      running.current ||
      scansInFlight.current ||
      !online
    )
      return;
    running.current = true;
    setBusy(true);
    setError("");
    try {
      const updated = unwrapVunaResponse<StockResult>(
        await applyWorkflowAction({
          pos_profile: profile,
          name: result.name,
          action,
          modified: result.modified,
        }),
      );
      setResult(updated);
    } catch (cause) {
      setError(
        cause instanceof Error
          ? cause.message
          : "Unable to apply this workflow action. Review the request in Desk before retrying.",
      );
    } finally {
      running.current = false;
      setBusy(false);
    }
  };
  return (
    <div data-focused-workflow className="mx-auto h-full w-full max-w-5xl space-y-5 overflow-y-auto p-5 pb-24">
      {fromStock && (
        <div className="flex items-center justify-between gap-3">
          <h1 className="font-semibold">New material request</h1>
          <Button
            variant="ghost"
            disabled={busy}
            onClick={() => navigateToStock("requests")}
          >
            Back to Stock
          </Button>
        </div>
      )}
      {requestName ? (
        <div className="flex items-center justify-between gap-3">
          <p className="text-sm font-semibold">Editing {requestName}</p>
          <Button
            variant="ghost"
            disabled={busy}
            onClick={() => navigateToStock("requests", requestName)}
          >
            Back to request
          </Button>
        </div>
      ) : null}
      {result ? (
        <StockResultNotice
          result={result}
          busy={busy || !online || pendingScans > 0}
          onWorkflowAction={(action) => void advanceWorkflow(action)}
        />
      ) : null}
      {error ? (
        <p
          role="alert"
          className="rounded-md bg-error-container p-3 text-sm text-on-error-container"
        >
          {error}
        </p>
      ) : null}
      {!online ? (
        <p role="status" className="text-sm text-error">
          Connect to the server to create a stock request.
        </p>
      ) : null}
      {recovering && !recoveryError ? (
        <p role="status">Loading request for editing…</p>
      ) : null}
      {recoveryError ? (
        <div className="space-y-2">
          <p role="alert" className="text-sm text-error">
            {recoveryError}
          </p>
          <Button
            variant="ghost"
            disabled={!online}
            onClick={() => {
              setRecoveryError("");
              setRecoveryRetry((value) => value + 1);
            }}
          >
            Retry loading request
          </Button>
        </div>
      ) : null}
      {!recovering ? (
        <>
          <fieldset disabled={busy} className="space-y-6">
            <div className="grid gap-4 sm:grid-cols-2">
              <label className="grid gap-1 text-sm">
                Warehouse
                <input
                  aria-label="Destination warehouse"
                  readOnly
                  value={warehouse}
                  className={stockFieldClass + " text-on-surface-variant"}
                />
              </label>
              <label className="grid gap-1 text-sm">
                Required by
                <input
                  type="date"
                  required
                  value={draft.requiredBy}
                  className={stockFieldClass}
                  onChange={(e) =>
                    setDraft({ ...draft, requiredBy: e.target.value })
                  }
                />
              </label>
            </div>
            {!requestName && held.length ? (
              <label className="text-sm">
                Held requests
                <select
                  aria-label="Resume held request"
                  value=""
                  disabled={
                    busy ||
                    pendingScans > 0 ||
                    !online ||
                    draft.lines.length > 0
                  }
                  onChange={(event) => void resume(event.target.value)}
                  className="mt-1 h-touch w-full rounded-md border border-outline-variant bg-surface px-3"
                >
                  <option value="">Select a request to resume</option>
                  {held.map((row) => (
                    <option key={row.name} value={row.name}>
                      {row.name}
                    </option>
                  ))}
                </select>
                {draft.lines.length > 0 ? (
                  <span className="text-xs text-on-surface-variant">
                    Hold or clear this request before resuming another request.
                  </span>
                ) : null}
              </label>
            ) : null}
            <section aria-label="Requested items" className="space-y-2">
              <h2 className="font-semibold">
                Requested items{" "}
                <span className="text-sm font-normal text-on-surface-variant">
                  {draft.lines[0]?.item.currency}
                </span>
              </h2>
              <div className="overflow-x-auto">
                <table className="w-full min-w-[35rem] text-left text-sm">
                  <thead className="border-y border-outline-variant text-on-surface-variant">
                    <tr>
                      {[
                        "Item name",
                        "Qty",
                        "UOM",
                        "Est. rate",
                        "Est. amount",
                        "",
                      ].map((h, i) => (
                        <th
                          key={i}
                          scope="col"
                          className={
                            "py-2 pr-3 font-medium " +
                            (i === 3 || i === 4 ? "text-right" : "")
                          }
                        >
                          {h}
                        </th>
                      ))}
                    </tr>
                  </thead>
                  <tbody>
                    {!draft.lines.length && (
                      <tr>
                        <td
                          colSpan={6}
                          className="py-3 text-on-surface-variant"
                        >
                          No items added yet.
                        </td>
                      </tr>
                    )}
                    {draft.lines.map((line, index) => {
                      const { item, uom, qty } = line;
                      const rate = requestUnitRate(line);
                      const edit = (
                        change: Partial<Pick<typeof line, "qty" | "uom">>,
                      ) =>
                        setDraft((current) => ({
                          ...current,
                          lines: current.lines.map((r, i) =>
                            i === index ? { ...r, ...change } : r,
                          ),
                        }));
                      return (
                        <tr
                          key={index}
                          className="border-b border-outline-variant"
                        >
                          <th scope="row" className="py-2 pr-3 font-medium">
                            <span className="block leading-5 [overflow-wrap:anywhere]">
                              {item.item_name || item.item_code}
                            </span>
                            <div className="flex min-h-7 items-center text-xs font-normal text-on-surface-variant">
                              <StockItemCode code={item.item_code} />
                            </div>
                          </th>
                          <td>
                            <input
                              type="number"
                              aria-label={"Quantity for " + item.item_code}
                              min="0.000001"
                              step="any"
                              className={stockFieldClass + " w-20"}
                              value={qty || ""}
                              onChange={(e) =>
                                edit({ qty: Number(e.target.value) })
                              }
                            />
                          </td>
                          <td>
                            <select
                              aria-label={"UOM for " + item.item_code}
                              className={stockFieldClass}
                              value={uom}
                              onChange={(e) => edit({ uom: e.target.value })}
                            >
                              {item.uoms.map((u) => (
                                <option key={u.uom}>{u.uom}</option>
                              ))}
                            </select>
                          </td>
                          <td className="pr-3 text-right">{money(rate)}</td>
                          <td className="pr-3 text-right">
                            {money(rate === null ? null : rate * qty)}
                          </td>
                          <td>
                            <button
                              type="button"
                              aria-label={"Remove " + item.item_name}
                              title={"Remove " + item.item_name}
                              className="inline-flex size-9 cursor-pointer items-center justify-center rounded-md text-error transition-colors hover:bg-error-container hover:text-on-error-container focus-visible:outline-2 focus-visible:outline-error"
                              onClick={() =>
                                setDraft((current) => ({
                                  ...current,
                                  lines: current.lines.filter(
                                    (_, i) => i !== index,
                                  ),
                                }))
                              }
                            >
                              <X size={16} />
                            </button>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
              <div
                className="max-w-lg"
                onFocus={() => setPicker(true)}
                onBlur={(e) => {
                  if (!e.currentTarget.contains(e.relatedTarget))
                    setPicker(false);
                }}
                onKeyDownCapture={(e) => {
                  if (
                    e.target instanceof HTMLInputElement &&
                    (e.key === "ArrowDown" || e.key === "ArrowUp")
                  ) {
                    e.preventDefault();
                    setPicker(true);
                    setActive((i) =>
                      Math.max(
                        0,
                        Math.min(
                          options.length - 1,
                          i + (e.key === "ArrowDown" ? 1 : -1),
                        ),
                      ),
                    );
                  } else if (e.key === "Escape") {
                    setPicker(false);
                  } else if (
                    e.key === "Enter" &&
                    picker &&
                    active >= 0 &&
                    options[active]
                  ) {
                    e.preventDefault();
                    e.stopPropagation();
                    add(options[active]);
                  }
                }}
              >
                <ItemSearch
                  value={query}
                  onChange={(q) => {
                    setQuery(q);
                    setPicker(true);
                    setActive(-1);
                  }}
                  onScan={scan}
                  scannerEnabled={!busy && !clear && !scannerOpen}
                  onOpenCamera={() => setScannerOpen(true)}
                  isLoading={picker && loading}
                />
                {picker && !!options.length && (
                  <div className="max-h-48 overflow-auto rounded-md border border-outline-variant">
                    {options.map((item, i) => (
                      <button
                        type="button"
                        key={item.item_code}
                        className={
                          "block w-full px-3 py-2 text-left text-sm " +
                          (i === active ? "bg-surface-container-high" : "")
                        }
                        onMouseDown={(e) => e.preventDefault()}
                        onClick={() => add(item)}
                      >
                        <strong className="block">{item.item_code}</strong>
                        {item.item_name !== item.item_code && item.item_name}
                      </button>
                    ))}
                  </div>
                )}
                {picker &&
                  !loading &&
                  !options.length &&
                  loadedQuery === query && <small>No matching items.</small>}
              </div>
            </section>
            <label className="grid gap-1 text-sm">
              Notes (optional)
              <textarea
                className={stockFieldClass}
                rows={2}
                maxLength={1000}
                value={draft.notes}
                onChange={(e) => setDraft({ ...draft, notes: e.target.value })}
              />
            </label>
            {(draft.workflow || workflow) && (
              <p className="text-sm">Workflow: {draft.workflow || workflow}</p>
            )}
            <div className="flex flex-wrap justify-end gap-2 border-t border-outline-variant pt-4">
              <Button
                variant="ghost"
                disabled={pendingScans > 0 || !draft.lines.length}
                onClick={() => setClear(true)}
              >
                Clear items
              </Button>
              <Button
                variant="secondary"
                disabled={pendingScans > 0 || invalid || !online}
                onClick={() => void save(true)}
              >
                Hold
              </Button>
              <Button
                disabled={pendingScans > 0 || invalid || !online}
                onClick={() => void save()}
              >
                {busy
                  ? "Saving…"
                  : draft.workflow || workflow || draft.submitAllowed === false
                    ? "Save request"
                    : "Submit request"}
              </Button>
            </div>
          </fieldset>
          {scannerOpen ? (
            <BarcodeScannerDialog
              open
              onClose={() => setScannerOpen(false)}
              onDetected={(barcode) => void scan(barcode)}
            />
          ) : null}
        </>
      ) : null}
      <ConfirmDialog
        isOpen={clear}
        title="Clear request"
        description="Discard this unsaved request draft? Your sales cart will not be changed."
        danger
        onCancel={() => setClear(false)}
        onConfirm={() => {
          setDraft((current) =>
            clearRequestDraft(current, Boolean(requestName)),
          );
          setClear(false);
        }}
      />
    </div>
  );
}
