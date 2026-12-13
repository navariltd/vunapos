import { useState } from "react";
import { ArrowLeft } from "lucide-react";
import { useFrappeGetCall, useFrappePostCall } from "frappe-react-sdk";
import { Button } from "../../components/ui/Button";
import { ConfirmDialog } from "../../components/ui/ConfirmDialog";
import { unwrapVunaResponse } from "../../services/vunaApi";
import { navigateToEntries } from "./navigation";
import { StockStatus } from "./stockUi";
import { stockDate } from "./stockFormatting";
import { StockEntryForm, type EntryDraft } from "./StockEntryForm";

type Row = {
  name: string;
  docstatus: number;
  stock_entry_type: string;
  posting_date: string;
  posting_time: string;
  owner: string;
};
type Details = Row & {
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
    s_warehouse?: string;
    t_warehouse?: string;
  }[];
};
const prefix = "vunapos.api.stock.";
const status = (n: number) => ["Draft", "Submitted", "Cancelled"][n];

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
  const [editing, setEditing] = useState<EntryDraft | null>(null);
  const [confirm, setConfirm] = useState(false);
  const [action, setAction] = useState<{action: string; next_state: string} | null>(null);
  const [busy, setBusy] = useState(false);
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
  const showFrom = entry?.items.some((row) => row.s_warehouse);
  const showTo = entry?.items.some((row) => row.t_warehouse);
  async function post() {
    if (!entry || busy) return;
    setBusy(true);
    setFailure("");
    setConfirm(false);
    try {
      unwrapVunaResponse(
        action ? await transition({pos_profile: profile, name, modified: entry.modified, action: action.action}) : await submit({ pos_profile: profile, name, modified: entry.modified })
      );
    } catch (e) {
      setFailure((e as Error).message || "Unable to submit stock entry.");
    } finally {
      try {
        await mutate();
      } finally {
        setBusy(false);
      }
    }
  }
  if (editing) return <StockEntryForm profile={profile} draft={editing} close={() => setEditing(null)}
    onSaved={() => { setEditing(null); void mutate(); }} />;
  return (
    <section className={name ? "h-full overflow-auto p-4" : ""}>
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
            {entry?.editor && <Button variant="secondary" disabled={busy} onClick={() => setEditing(entry.editor!)}>Edit</Button>}
            {entry?.workflow ? <div className="flex flex-wrap gap-2">
              {entry.workflow.actions.map(t => <Button key={t.action} disabled={busy} onClick={() => {setAction(t); setConfirm(true);}}>{t.action}</Button>)}
              {entry.docstatus === 0 && !entry.workflow.actions.length && <p className="text-sm text-on-surface-variant">No workflow actions are available to you at this stage.</p>}
            </div> : entry?.can_submit && (
              <Button disabled={busy} onClick={() => {setAction(null); setConfirm(true);}}>
                Submit stock entry
              </Button>
            )}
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
            <div className="overflow-x-auto rounded-lg border border-outline-variant p-4">
              <h2 className="mb-3 font-semibold">Items</h2>
              <table className="w-full text-left text-sm">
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
                  {entry.items.map((r, i) => (
                    <tr className="border-t" key={i}>
                      <td className="p-2">
                        {r.item_name || r.item_code}
                        {r.item_name && r.item_name !== r.item_code && (
                          <small className="block text-on-surface-variant">
                            {r.item_code}
                          </small>
                        )}
                      </td>
                      <td>
                        {r.qty} {r.uom}
                      </td>
                      {showFrom && <td>{r.s_warehouse || "—"}</td>}
                      {showTo && <td>{r.t_warehouse || "—"}</td>}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            {entry.remarks && (
              <p className="whitespace-pre-wrap">Remarks: {entry.remarks}</p>
            )}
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
