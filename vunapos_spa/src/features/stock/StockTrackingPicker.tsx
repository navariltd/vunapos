import { useEffect, useId, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { ChevronDown, X } from "lucide-react";
import { useFrappeGetCall } from "frappe-react-sdk";
import { Button } from "../../components/ui/Button";
import { SearchSelect } from "../../components/ui/SearchSelect";
import { stockFieldClass } from "./stockFormatting";

export type Allocation = { batch_no?: string; serial_no?: string; qty: number };
type Batch = { batch_no: string; qty: number; expiry_date?: string };
type Row = {
  name: string;
  item_name: string;
  qty: string;
  uom: string;
  stock_uom: string;
  autoTrack?: boolean;
  has_batch_no?: number;
  has_serial_no?: number;
  tracking?: Allocation[];
};
const sum = (parts: Allocation[]) => parts.reduce((s, p) => s + p.qty, 0);
const fmt = (n: number) =>
  Number(n.toFixed(8)).toLocaleString(undefined, { maximumFractionDigits: 8 });

export function TrackingPicker({
  row,
  warehouse,
  inward,
  required,
  change,
}: {
  row: Row;
  warehouse: string;
  inward: boolean;
  required: number;
  change: (parts: Allocation[], automatic: boolean) => void;
}) {
  const [draft, setDraft] = useState<Allocation[] | null>(null);
  const dialog = useRef<HTMLDialogElement>(null),
    trigger = useRef<HTMLButtonElement>(null);
  const heading = useId(),
    searchId = useId();
  const serial = !!row.has_serial_no,
    outgoingBatches = !inward && !serial,
    open = draft !== null;
  const auto = outgoingBatches && !!row.autoTrack;
  const latest = useRef(change);
  latest.current = change;
  const started = useRef(false);
  const { data, error, mutate } = useFrappeGetCall<{ message: Batch[] }>(
    "erpnext.stock.doctype.serial_and_batch_bundle.serial_and_batch_bundle.get_auto_data",
    {
      item_code: row.name,
      warehouse,
      has_batch_no: 1,
      qty: 0,
      based_on: "Expiry",
    },
    warehouse && outgoingBatches && (open || auto)
      ? ["stock-entry-batch-balances", row.name, warehouse]
      : null,
    { keepPreviousData: false }
  );
  const [query, setQuery] = useState<string | null>(null);
  const serialOptions = useFrappeGetCall<{ message: { value: string }[] }>(
    "frappe.desk.search.search_link",
    {
      doctype: "Serial No",
      txt: query ?? "",
      filters: JSON.stringify({
        item_code: row.name,
        warehouse,
        status: "Active",
      }),
    },
    open && serial && !inward && query !== null
      ? ["stock-entry-serials", row.name, warehouse, query]
      : null
  );
  useEffect(() => {
    if (
      !auto ||
      open ||
      started.current ||
      !Array.isArray(data?.message) ||
      !(required > 0)
    )
      return;
    started.current = true;
    let left = required;
    const picked: Allocation[] = [];
    for (const b of data.message) {
      const qty = Math.min(left, Number(b.qty));
      if (qty > 0) {
        picked.push({ batch_no: b.batch_no, qty });
        left -= qty;
      }
      if (left <= 0) break;
    }
    latest.current(picked, true);
  }, [auto, open, data, required]);
  useEffect(() => {
    if (!open) return;
    const el = dialog.current!;
    if (el.showModal) el.showModal();
    else el.setAttribute("open", "");
    return () => {
      el.close?.();
      trigger.current?.focus();
    };
  }, [open]);
  const parts = row.tracking ?? [],
    delta = required - sum(parts);
  const label =
    Math.abs(delta) > 1e-8 && parts.length
      ? delta > 0
        ? fmt(delta) + " " + row.stock_uom + " still needed"
        : fmt(-delta) + " " + row.stock_uom + " over"
      : parts.length
      ? serial
        ? parts.length + " serial" + (parts.length === 1 ? "" : "s")
        : parts.length === 1
        ? "Batch " + parts[0].batch_no
        : parts.length + " batches · " + fmt(sum(parts)) + " " + row.stock_uom
      : serial
      ? "Scan serials"
      : inward
      ? "Enter batch"
      : auto && !data && !error
      ? "Finding batch…"
      : "Select batch";
  function close() {
    setDraft(null);
    setQuery(null);
  }
  const lines = draft ?? [];
  const available = Array.isArray(data?.message) ? data.message : [];
  const valid =
    lines.length > 0 &&
    Math.abs(sum(lines) - required) < 1e-8 &&
    lines.every(
      (p) =>
        p.qty > 0 &&
        (!serial || p.serial_no?.trim()) &&
        (!row.has_batch_no || (!inward && serial) || p.batch_no?.trim()) &&
        (!outgoingBatches ||
          available.some(
            (b) => b.batch_no === p.batch_no && p.qty <= Number(b.qty) + 1e-8
          ))
    ) &&
    new Set(lines.map((p) => (serial ? p.serial_no : p.batch_no))).size ===
      lines.length;
  const edit = (i: number, patch: Partial<Allocation>) =>
    setDraft(lines.map((p, j) => (i === j ? { ...p, ...patch } : p)));
  const remove = (i: number) => setDraft(lines.filter((_, j) => j !== i));
  return (
    <>
      <button
        type="button"
        ref={trigger}
        aria-haspopup="dialog"
        className="inline-flex min-h-7 shrink-0 cursor-pointer items-center gap-1 rounded px-1 hover:bg-surface-container-high hover:text-on-surface"
        onClick={() => {
          setDraft(
            parts.length
              ? [...parts]
              : inward
              ? [{ qty: serial ? 1 : required }]
              : []
          );
        }}
      >
        {label}
        <ChevronDown size={13} />
      </button>
      {open &&
        createPortal(
          <dialog
            ref={dialog}
            aria-labelledby={heading}
            onCancel={(e) => {
              e.preventDefault();
              close();
            }}
            onClick={(e) => {
              if (e.target === dialog.current) {
                const r = dialog.current!.getBoundingClientRect();
                if (
                  e.clientX < r.left ||
                  e.clientX > r.right ||
                  e.clientY < r.top ||
                  e.clientY > r.bottom
                )
                  close();
              }
            }}
            className="fixed inset-0 m-auto h-fit max-h-[90dvh] w-[calc(100%-1.5rem)] max-w-3xl overflow-hidden rounded-xl border border-outline-variant bg-surface p-0 text-on-surface shadow-xl backdrop:bg-black/45"
          >
            <div className="flex max-h-[calc(90dvh-2px)] flex-col">
              <header className="flex shrink-0 items-start justify-between gap-3 border-b border-outline-variant p-4">
                <div>
                  <h2 id={heading} className="text-lg font-semibold">
                    {serial ? "Serial numbers" : "Select batches"} ·{" "}
                    {row.item_name}
                  </h2>
                  <p className="mt-1 text-sm text-on-surface-variant">
                    {warehouse} · {row.qty} {row.uom}
                    {row.uom !== row.stock_uom &&
                      " = " + fmt(required) + " " + row.stock_uom}
                  </p>
                </div>
                <button
                  aria-label="Close"
                  type="button"
                  onClick={close}
                  className="p-2"
                >
                  <X size={18} />
                </button>
              </header>
              <div className="min-h-0 space-y-3 overflow-auto p-4">
                {outgoingBatches &&
                  (error ? (
                    <p role="alert">
                      Could not load batches.{" "}
                      <button type="button" onClick={() => void mutate()}>
                        Retry
                      </button>
                    </p>
                  ) : !data ? (
                    <p>Loading batches…</p>
                  ) : (
                    !available.length && (
                      <p>No batches available in this warehouse.</p>
                    )
                  ))}
                {inward && (
                  <p className="text-sm text-on-surface-variant">
                    Enter the numbers on the incoming stock. New numbers are
                    created when you save the draft.
                  </p>
                )}
                <table className="w-full text-left text-sm">
                  <thead className="border-b border-outline-variant text-on-surface-variant">
                    <tr>
                      {!!row.has_batch_no && (!serial || inward) && (
                        <th className="py-2">Batch No</th>
                      )}
                      {serial && <th>Serial No</th>}
                      {outgoingBatches && <th>Available</th>}
                      <th>Qty ({row.stock_uom})</th>
                      <th aria-label="Row actions" />
                    </tr>
                  </thead>
                  <tbody>
                    {!lines.length && (
                      <tr>
                        <td
                          colSpan={4}
                          className="p-4 text-center text-on-surface-variant"
                        >
                          No rows
                        </td>
                      </tr>
                    )}
                    {lines.map((p, i) => {
                      const batch = available.find(
                        (b) => b.batch_no === p.batch_no
                      );
                      return (
                        <tr key={i} className="border-b border-outline-variant">
                          {!!row.has_batch_no && (!serial || inward) && (
                            <td className="py-2 pr-2">
                              {inward ? (
                                <input
                                  className={stockFieldClass}
                                  aria-label={"Batch " + (i + 1)}
                                  placeholder="Batch number"
                                  value={p.batch_no ?? ""}
                                  onChange={(e) =>
                                    edit(i, { batch_no: e.target.value })
                                  }
                                />
                              ) : (
                                <>
                                  <label className="sr-only" htmlFor={searchId+"-batch-"+i}>Batch {i+1}</label>
                                  <SearchSelect
                                    id={searchId+"-batch-"+i}
                                    value={p.batch_no ?? ""}
                                    placeholder="Select batch"
                                    searchLabel="Search batch number"
                                    listLabel="Available batches"
                                    emptyLabel="No matching batches."
                                    options={available.filter(b =>
                                      !lines.some((other,j) => j !== i && other.batch_no === b.batch_no)
                                    ).map(b => ({
                                      value: b.batch_no,
                                      description: fmt(Number(b.qty))+" "+row.stock_uom+" available"+(b.expiry_date?" · Expires "+b.expiry_date:""),
                                    }))}
                                    onSelect={batch_no=>edit(i,{batch_no})}
                                    loading={!data && !error}
                                    error={!!error}
                                    retry={()=>void mutate()}
                                  />
                                  {p.batch_no && data && !batch && <small>Batch unavailable</small>}
                                </>
                              )}
                            </td>
                          )}
                          {serial && (
                            <td className="py-2 pr-2">
                              {inward ? (
                                <input
                                  className={stockFieldClass}
                                  aria-label={"Serial " + (i + 1)}
                                  placeholder="Serial number"
                                  value={p.serial_no ?? ""}
                                  onChange={(e) =>
                                    edit(i, { serial_no: e.target.value })
                                  }
                                />
                              ) : (
                                <SearchSelect
                                  id={searchId + "-" + i}
                                  value={p.serial_no ?? ""}
                                  options={(
                                    serialOptions.data?.message ?? []
                                  ).filter(
                                    (opt) =>
                                      !lines.some(
                                        (other, j) =>
                                          j !== i &&
                                          other.serial_no === opt.value
                                      )
                                  )}
                                  placeholder="Scan or search serial"
                                  searchLabel="Scan or search serial"
                                  listLabel="Available serials"
                                  emptyLabel="No matches."
                                  onQuery={setQuery}
                                  onSelect={(v) =>
                                    edit(i, {
                                      serial_no: v,
                                      batch_no: undefined,
                                    })
                                  }
                                />
                              )}
                            </td>
                          )}
                          {outgoingBatches && (
                            <td>{batch ? fmt(Number(batch.qty)) : "—"}</td>
                          )}
                          <td>
                            {serial ? (
                              1
                            ) : (
                              <input
                                aria-label={"Quantity " + (i + 1)}
                                type="number"
                                step="any"
                                min="0"
                                max={batch?.qty}
                                className={stockFieldClass + " w-20"}
                                value={p.qty || ""}
                                onChange={(e) =>
                                  edit(i, { qty: Number(e.target.value) })
                                }
                              />
                            )}
                          </td>
                          <td>
                            <button
                              type="button"
                              aria-label={"Remove allocation " + (i + 1)}
                              className="p-2"
                              onClick={() => remove(i)}
                            >
                              <X size={16} />
                            </button>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
                <Button
                  variant="ghost"
                  size="sm"
                  onClick={() =>
                    setDraft([
                      ...lines,
                      { qty: serial ? 1 : Math.max(0, required - sum(lines)) },
                    ])
                  }
                >
                  Add row
                </Button>
              </div>
              <footer className="flex shrink-0 flex-wrap items-center justify-between gap-2 border-t border-outline-variant p-4">
                <span aria-live="polite" className="text-sm">
                  {fmt(sum(lines))} of {fmt(required)} {row.stock_uom} selected
                </span>
                <div className="flex gap-2">
                  <Button variant="ghost" onClick={close}>
                    Cancel
                  </Button>
                  <Button
                    disabled={!valid}
                    onClick={() => {
                      change(lines, false);
                      close();
                    }}
                  >
                    Apply
                  </Button>
                </div>
              </footer>
            </div>
          </dialog>,
          document.body
        )}
    </>
  );
}
