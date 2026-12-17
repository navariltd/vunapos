import { useEffect, useRef, useState } from "react";
import { useFrappePostCall } from "frappe-react-sdk";
import { Plus } from "lucide-react";
import { RequestItemSelector } from "./RequestItemSelector";
import { StockSelectedItems } from "./StockItemWorkspace";
import { stockFieldClass } from "./stockFormatting";
import { Button } from "../../components/ui/Button";
import { ConfirmDialog } from "../../components/ui/ConfirmDialog";
import { unwrapVunaResponse } from "../../services/vunaApi";
import { useConnectivityStore } from "../../lib/stores/connectivityStore";
import {
  clearRequestDraft,
  requestDraftScope,
  loadRequestDraft,
  newRequestDraft,
  saveRequestDraft,
  type RequestDraft,
} from "./requestDraft";
import { stockMethods, type StockResult } from "./types";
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
  const [selecting, setSelecting] = useState(false);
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
  const invalid =
    !draft.lines.length ||
    draft.lines.some((row) => !Number.isFinite(row.qty) || row.qty <= 0) ||
    !draft.requiredBy;
  const save = async (hold = false) => {
    if (
      recovering ||
      running.current ||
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
  const resume = async (name: string) => {
    if (!name || running.current) return;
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
  if (selecting) return <RequestItemSelector profile={profile} warehouse={warehouse} initial={draft.lines} atTop={atTop}
    onCancel={() => setSelecting(false)} onConfirm={lines => { setDraft(current => ({ ...current, lines })); setResult(null); setSelecting(false); }}/>;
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
          busy={busy || !online}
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
              <div className="flex items-center justify-between gap-3"><h2 className="font-semibold">Requested items</h2><Button type="button" className="gap-2" disabled={!online || busy} onClick={() => setSelecting(true)}><Plus size={16}/>Add items</Button></div>
              <StockSelectedItems rows={draft.lines.map((row, index) => ({ key: String(index), name: row.item.item_name, code: row.item.item_code, qty: row.qty, uom: row.uom }))}/>
            </section>
            {(draft.workflow || workflow) && (
              <p className="text-sm">Workflow: {draft.workflow || workflow}</p>
            )}
            <div className="flex flex-wrap justify-end gap-2 border-t border-outline-variant pt-4">
              <Button
                variant="ghost"
                disabled={!draft.lines.length}
                onClick={() => setClear(true)}
              >
                Clear items
              </Button>
              <Button
                variant="secondary"
                disabled={invalid || !online}
                onClick={() => void save(true)}
              >
                Hold
              </Button>
              <Button
                disabled={invalid || !online}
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
