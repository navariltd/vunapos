import { useEffect, useRef, useState } from "react";
import { requiresWorkflowConfirmation } from "./workflowConfirmation";
import { ArrowLeft, ChevronDown } from "lucide-react";
import { useFrappeGetCall, useFrappePostCall } from "frappe-react-sdk";
import { Button } from "../../components/ui/Button";
import { ConfirmDialog } from "../../components/ui/ConfirmDialog";
import { unwrapVunaResponse } from "../../services/vunaApi";
import { navigateToEntries } from "./navigation";
import { StockStatus } from "./stockUi";
import { stockDate } from "./stockFormatting";
import { Sheet } from "../../components/ui/Sheet";
import { StockItemCode } from "./StockItemCode";
import { StockEntryForm, type EntryDraft } from "./StockEntryForm";
import { StockActionMenu, StockAdditionalInfo, StockDocumentActions, StockMenu, StockWarehouseRoute } from "./StockDocumentUi";
import { ReturnRequests } from "../returns/ReturnRequests";
import { useConnectivityStore } from "../../lib/stores/connectivityStore";
import { sharedWarehouse, stockItemHeading, stockDocumentDate } from "./stockDetailsPresentation";

type Row = {
  name: string;
  docstatus: number;
  stock_entry_type: string;
  posting_date: string;
  posting_time: string;
  owner: string;
};
type Details = Row & {
  purpose?: string;
  company?: string;
  editor?: EntryDraft | null;
  workflow?: {name: string; state: string; actions: {action: string; next_state: string}[]} | null;
  modified: string;
  can_submit: boolean;
  remarks: string;
  items: {
    item_code: string;
    item_name: string;
    qty: number;
    uom: string;
    stock_uom?: string;
    batch_no?: string;
    serial_no?: string;
    transfer_qty?: number;
    is_finished_item?: number;
    is_scrap_item?: number;
    tracking?: {batch_no?:string; serial_no?:string; qty:number}[];
    s_warehouse?: string;
    t_warehouse?: string;
  }[];
};
const prefix = "vunapos.api.stock.";
const status = (n: number) => ["Draft", "Submitted", "Cancelled"][n];
type EntryItem = Details["items"][number];
function trackingLabel(parts: NonNullable<EntryItem["tracking"]>) {
  if (parts.some(p => p.serial_no)) return parts.length === 1 ? "Serial " + parts[0].serial_no : parts.length + " serials";
  return parts.length === 1 ? "Batch " + parts[0].batch_no : parts.length + " batches";
}

export function ManualStockEntries({
  profile,
  name,
  submitted = false,
}: {
  profile: string;
  name?: string;
  submitted?: boolean;
}) {
  const [start, page] = useState(0);
  const online = useConnectivityStore(state => state.state === "reachable");
  const [review, setReview] = useState<EntryItem | null>(null);
  const [editing, setEditing] = useState<EntryDraft | null>(null);
  const [confirm, setConfirm] = useState(false);
  const [action, setAction] = useState<{action: string; next_state: string} | null>(null);
  const [busy, setBusy] = useState(false);
  const running = useRef(false);
  const [failure, setFailure] = useState("");
  const { call: submit } = useFrappePostCall(prefix + "submit_stock_entry");
  const { call: transition } = useFrappePostCall(prefix + "stock_entry_workflow_action");
  const { data, error, mutate } = useFrappeGetCall(
    prefix + (name ? "pos_stock_entry_details" : "pos_stock_entries"),
    name
      ? { pos_profile: profile, name }
      : { pos_profile: profile, start, docstatus: submitted ? 1 : 0 },
    ["manual-stock", profile, name, start, submitted],
    { keepPreviousData: false }
  );
  let entry: Details | undefined,
    rows: Row[] = [],
    problem = error?.message;
  try {
    if (data && name) entry = unwrapVunaResponse<Details>(data);
    else if (data) rows = unwrapVunaResponse<Row[]>(data);
  } catch (e) {
    problem = (e as Error).message;
  }
  const source = sharedWarehouse(entry?.items || [], "s_warehouse");
  const destination = sharedWarehouse(entry?.items || [], "t_warehouse");
  const showFrom = !source && entry?.items.some((row) => row.s_warehouse);
  const showTo = !destination && entry?.items.some((row) => row.t_warehouse);
  const groups = new Map<string, EntryItem[]>();
  entry?.items.forEach(row => { const heading = stockItemHeading(entry.purpose, row); groups.set(heading, [...(groups.get(heading) || []), row]); });
  const initialEdit = useRef(false);
  useEffect(() => {
    if (entry?.editor && !initialEdit.current && window.history.state?.editStockEntry === name) {
      initialEdit.current = true;
      setEditing(entry.editor);
    }
  }, [entry, name]);
  async function post(selected = action) {
    if (!entry || running.current) return;
    running.current = true;
    setBusy(true);
    setFailure("");
    setConfirm(false);
    try {
      unwrapVunaResponse(
        selected ? await transition({pos_profile: profile, name, modified: entry.modified, action: selected.action}) : await submit({ pos_profile: profile, name, modified: entry.modified })
      );
    } catch (e) {
      setFailure((e as Error).message || "Unable to submit stock entry.");
    } finally {
      try {
        await mutate();
      } finally {
        setBusy(false);
        running.current = false;
      }
    }
  }
  if (editing) return <StockEntryForm profile={profile} draft={editing} close={() => setEditing(null)}
    onSaved={() => { setEditing(null); void mutate(); }} />;
  return (
    <section className={name ? "retail-theme stock-document h-full overflow-auto bg-surface p-4 text-on-surface" : ""}>
      <div className={name ? "mx-auto max-w-6xl space-y-4" : "space-y-4"}>
        {name && (
          <header className="flex flex-wrap items-start justify-between gap-3">
            <div className="flex items-center gap-3">
              <button
                type="button"
                aria-label="Back to stock entries"
                title="Back to stock entries"
                className="grid size-10 place-items-center rounded-md hover:bg-surface-container-low"
                onClick={() =>
                  navigateToEntries(
                    undefined,
                    entry ? entry.docstatus === 1 : submitted
                  )
                }
              >
                <ArrowLeft aria-hidden="true" className="size-5" />
              </button>
              <div>
                <h1 className="text-xl font-semibold">{name}</h1>
                {entry?.posting_date && <p className="text-sm text-on-surface-variant">{stockDocumentDate(entry.posting_date)} {entry.posting_time?.split(".")[0]}</p>}
                {entry && (
                  <div className="mt-2 flex items-center gap-2">
                    <StockStatus status={entry.workflow?.state || status(entry.docstatus)} workflow={Boolean(entry.workflow)} />
                    <span className="text-sm text-on-surface-variant">
                      {entry.stock_entry_type}
                    </span>
                  </div>
                )}
              </div>
            </div>
            <div className="flex flex-wrap gap-2">
            <StockDocumentActions>
            {entry?.editor && <Button variant="ghost" disabled={busy} onClick={() => setEditing(entry.editor!)}>Edit</Button>}
            {entry?.workflow ? <StockActionMenu actions={entry.workflow.actions} disabled={busy} onChoose={t => { if(requiresWorkflowConfirmation(t)){setAction(t); setConfirm(true);}else void post(t); }} /> : entry?.can_submit && (
              <Button disabled={busy} onClick={() => {setAction(null); setConfirm(true);}}>
                Submit stock entry
              </Button>
            )}
            </StockDocumentActions>
            <StockMenu disabled={busy}>
              <Button variant="ghost" className="w-full justify-start" onClick={() => void mutate()}>Refresh</Button>
              <a role="menuitem" className="flex min-h-11 items-center px-4 text-sm" href={`/desk/stock-entry/${encodeURIComponent(name)}`} target="_blank" rel="noreferrer">Open in Desk</a>
            </StockMenu>
            </div>
          </header>
        )}
        {failure && <p role="alert">{failure}</p>}
        {problem ? (
          <p role="alert">
            {problem} <Button onClick={() => void mutate()}>Retry</Button>
          </p>
        ) : !data ? (
          <p>Loading stock entries…</p>
        ) : entry ? (
          <>
            <StockWarehouseRoute source={source} destination={destination} />
            {[...groups].map(([heading, items]) => <section key={heading}>
              <h2 className="mb-3 font-semibold">{heading}</h2>
              <table className="stock-items">
                <thead>
                  <tr>
                    {[
                      "Item",
                      "Quantity",
                      ...(showFrom ? ["From"] : []),
                      ...(showTo ? ["To"] : []),
                    ].map((h) => (
                      <th className="p-2" key={h}>
                        {h}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {items.map((r, i) => (
                    <tr className="border-t" key={i}>
                      <td className="p-2">
                        <span className="block font-medium leading-5 [overflow-wrap:anywhere]">{r.item_name || r.item_code}</span>
                        <div className="flex min-h-7 items-center gap-x-1.5 whitespace-nowrap text-xs text-on-surface-variant">
                          <StockItemCode code={r.item_code} />
                          {!!r.tracking?.length && <button type="button" aria-haspopup="dialog" onClick={() => setReview(r)}
                            className="inline-flex min-h-7 shrink-0 cursor-pointer items-center gap-1 rounded px-1 hover:bg-surface-container-high hover:text-on-surface">
                            {trackingLabel(r.tracking)} <ChevronDown size={13} aria-hidden="true" />
                          </button>}
                        </div>
                        {(r.batch_no || r.serial_no) && <p className="whitespace-pre-wrap text-xs text-on-surface-variant">{[r.batch_no && `Batch: ${r.batch_no}`, r.serial_no && `Serial: ${r.serial_no}`].filter(Boolean).join(" · ")}</p>}
                      </td>
                      <td data-label="Quantity">
                        {r.qty} {r.uom}
                        {r.transfer_qty != null && <small className="block text-on-surface-variant">{r.transfer_qty} {r.stock_uom}</small>}
                      </td>
                      {showFrom && <td data-label="From">{r.s_warehouse || "—"}</td>}
                      {showTo && <td data-label="To">{r.t_warehouse || "—"}</td>}
                    </tr>
                  ))}
                </tbody>
              </table>
            </section>)}
            {entry.docstatus === 1 && <ReturnRequests posProfile={profile} context="Depot" sourceDoctype="Stock Entry" sourceName={entry.name} online={online} />}
            <StockAdditionalInfo>
              <div><dt>Company</dt><dd>{entry.company || "—"}</dd></div>
              <div><dt>Created by</dt><dd>{entry.owner || "—"}</dd></div>
              {entry.workflow && <div><dt>Workflow</dt><dd>{entry.workflow.name}</dd></div>}
            </StockAdditionalInfo>
            {entry.remarks && (
              <p className="whitespace-pre-wrap">Remarks: {entry.remarks}</p>
            )}
            <Sheet isOpen={!!review} title={"Batch / serial details · " + (review?.item_name || review?.item_code || "")}
              description={review?.item_code} onClose={() => setReview(null)}>
              {review?.tracking?.map((p,j) => <div key={j} className="flex justify-between gap-4 border-b border-outline-variant py-2 text-sm">
                <span>{[p.batch_no,p.serial_no].filter(Boolean).join(" · ")}</span><span>{p.qty.toLocaleString()} {review.stock_uom}</span>
              </div>)}
            </Sheet>
            <ConfirmDialog
              isOpen={confirm}
              title={action ? action.action + "?" : "Submit stock entry?"}
              description={action ? `Move this stock entry from ${entry.workflow?.state} to ${action.next_state}?` : "This posts the stock movement to the inventory ledger."}
              confirmLabel={action?.action || "Submit"}
              onConfirm={() => void post()}
              onCancel={() => setConfirm(false)}
            />
          </>
        ) : (
          <>
            {!rows.length && (
              <p>
                No {submitted ? "submitted" : "draft"} stock entries for this
                till warehouse.
              </p>
            )}
            {!!rows.length && (
              <div className="max-h-[32rem] overflow-auto rounded-lg border border-outline-variant">
                <table className="w-full min-w-[720px] text-left text-sm">
                  <thead className="sticky top-0 z-10 bg-surface-container-low text-xs text-on-surface-variant">
                    <tr>
                      {[
                        "Stock entry",
                        "Date / time",
                        "Entry type",
                        "Created by",
                        "Status",
                      ].map((h) => (
                        <th className="px-3 py-3" key={h}>
                          {h}
                        </th>
                      ))}
                    </tr>
                  </thead>
                  <tbody>
                    {rows.slice(0, 20).map((r) => (
                      <tr
                        key={r.name}
                        className="h-16 cursor-pointer border-t border-outline-variant hover:bg-surface-container-low focus-within:bg-surface-container-low"
                        onClick={() => navigateToEntries(r.name, submitted)}
                      >
                        <td className="px-3 font-medium">
                          <button
                            onClick={(e) => {
                              e.stopPropagation();
                              navigateToEntries(r.name, submitted);
                            }}
                          >
                            {r.name}
                          </button>
                        </td>
                        <td className="px-3">
                          {stockDate(r.posting_date)}
                          <small className="block text-on-surface-variant">
                            {r.posting_time?.split(".")[0]}
                          </small>
                        </td>
                        <td className="px-3">{r.stock_entry_type}</td>
                        <td className="px-3">{r.owner}</td>
                        <td className="px-3">
                          <StockStatus status={status(r.docstatus)} />
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
            {(start > 0 || rows.length > 20) && (
              <div className="flex gap-2">
                <Button disabled={!start} onClick={() => page(start - 20)}>
                  Previous
                </Button>
                <Button
                  disabled={rows.length <= 20}
                  onClick={() => page(start + 20)}
                >
                  Next
                </Button>
              </div>
            )}
          </>
        )}
      </div>
    </section>
  );
}
