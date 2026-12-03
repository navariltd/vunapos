import { useEffect, useRef, useState } from "react";
import { Button } from "../src/components/ui/Button";
import { CartLineSummary } from "../src/features/pos/components/CartLineSummary";
import { SellingWorkspace } from "../src/features/pos/components/SellingWorkspace";
import type { InvoiceItemDTO, ItemDTO } from "../src/features/pos/types";
import { formatCurrency } from "../src/features/pos/utils";

type Line = InvoiceItemDTO & { serial?: string; batch?: string };

function readDraft(key: string): Line[] {
  const raw = localStorage.getItem(key);
  if (raw === null) return [];
  const rows: unknown = JSON.parse(raw);
  if (
    !Array.isArray(rows) ||
    !rows.every(
      (row) =>
        row &&
        typeof row.row_name === "string" &&
        typeof row.item_code === "string" &&
        typeof row.item_name === "string" &&
        Number.isFinite(row.qty) &&
        row.qty > 0 &&
        Number.isFinite(row.rate) &&
        Number.isFinite(row.amount),
    )
  ) {
    throw new Error("Unable to read the saved basket on this till.");
  }
  return rows;
}

type Props = {
  storageKey: string;
  opening: string;
  currency?: string;
  items: ItemDTO[];
  query: string;
  changeQuery: (query: string) => void;
  loading: boolean;
  busy: boolean;
  closeShift: () => void;
  lookup: (barcode: string) => Promise<ItemDTO>;
};

export function BasketWorkspace({
  storageKey,
  opening,
  currency,
  items,
  query,
  changeQuery,
  loading,
  busy,
  closeShift,
  lookup,
}: Props) {
  const [initial] = useState(() => {
    try {
      return { rows: readDraft(storageKey), error: "" };
    } catch {
      return {
        rows: [],
        error:
          "The saved basket could not be read. Reopen this shift after checking device storage.",
      };
    }
  });
  const [lines, setLines] = useState(initial.rows);
  const current = useRef(lines);
  const mounted = useRef(true);
  const [scanning, setScanning] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const latestQuery = useRef(query);
  useEffect(() => {
    latestQuery.current = query;
  }, [query]);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);
  function save(next: Line[]) {
    if (initial.error) throw new Error(initial.error);
    try {
      if (next.length) localStorage.setItem(storageKey, JSON.stringify(next));
      else localStorage.removeItem(storageKey);
    } catch {
      throw new Error(
        "The basket could not be saved. Check available storage and try again.",
      );
    }
    current.current = next;
    setLines(next);
    setError("");
  }
  function add(item: ItemDTO) {
    if (busy)
      throw new Error("Wait for the shift update before adding an item.");
    if (item.has_variants)
      throw new Error("Choose a specific variant by name or barcode.");
    if (item.ordering_paused)
      throw new Error(
        item.availability_reason || "Ordering is paused for this item.",
      );
    const serial = item.scan_tracking?.serial_no || undefined;
    const batch = item.scan_tracking?.batch_no || undefined;
    if (item.has_serial_no && !serial)
      throw new Error("Scan the serial number to add this item.");
    if (item.has_batch_no && !batch)
      throw new Error("Scan the batch number to add this item.");
    const unit = item.uom || item.sales_uom || item.stock_uom;
    const rate = item.item_tax?.gross_rate ?? item.rate ?? item.price_list_rate;
    if (rate == null || !Number.isFinite(rate))
      throw new Error("This item has no usable catalogue price.");
    const factor = item.conversion_factor || 1;
    const id = JSON.stringify([
      item.item_code,
      unit,
      factor,
      batch,
      serial,
      rate,
    ]);
    const rows = current.current;
    const previous = rows.find((row) => row.row_name === id);
    if (serial && rows.some((row) => row.serial === serial))
      throw new Error("This serial number is already in the basket.");
    const qty = (previous?.qty || 0) + 1;
    const line: Line = {
      row_name: id,
      item_code: item.item_code,
      item_name: item.item_name,
      uom: unit,
      qty,
      rate,
      amount: qty * rate,
      conversion_factor: factor,
      serial,
      batch,
    };
    save(
      previous
        ? rows.map((row) => (row.row_name === id ? line : row))
        : [...rows, line],
    );
    setNotice(`${item.item_name} · ${qty} ${unit || ""} in basket`);
  }
  function report(err: unknown) {
    setError(err instanceof Error ? err.message : String(err));
    setNotice("");
  }
  async function scan(barcode: string) {
    setScanning(true);
    try {
      const item = await lookup(barcode);
      if (!mounted.current) return;
      add(item);
      if (latestQuery.current.trim() === barcode.trim()) changeQuery("");
    } catch (err) {
      if (mounted.current) report(err);
    } finally {
      if (mounted.current) setScanning(false);
    }
  }
  const basket = (
    <div className="flex h-full min-h-0 flex-col bg-surface p-4">
      <h3 className="font-semibold">Draft basket</h3>
      <div className="my-3 min-h-0 flex-1 space-y-2 overflow-y-auto">
        {!lines.length && (
          <p className="text-sm text-on-surface-variant">
            Add an item or scan its barcode.
          </p>
        )}
        {lines.map((line) => (
          <article
            key={line.row_name}
            className="rounded-md border border-outline-variant bg-surface-container-low"
          >
            <CartLineSummary
              item={line}
              lineId={line.row_name}
              currency={currency}
              quantityLocked={!!line.serial}
              onRemove={(id) => {
                try {
                  save(current.current.filter((row) => row.row_name !== id));
                  setNotice("");
                } catch (err) {
                  report(err);
                }
              }}
              onUpdateQty={async (id, qty) => {
                if (
                  !Number.isFinite(qty) ||
                  qty <= 0 ||
                  !Number.isFinite(qty * line.rate)
                )
                  throw new Error("Enter a valid quantity.");
                save(
                  current.current.map((row) =>
                    row.row_name === id
                      ? { ...row, qty, amount: qty * row.rate }
                      : row,
                  ),
                );
                setNotice("");
              }}
            />
            {(line.serial || line.batch) && (
              <p className="px-3 pb-2 text-xs">
                {[
                  line.batch && "Batch " + line.batch,
                  line.serial && "Serial " + line.serial,
                ]
                  .filter(Boolean)
                  .join(" · ")}
              </p>
            )}
          </article>
        ))}
      </div>
      <div className="flex justify-between border-t border-outline-variant pt-3 font-semibold">
        <span>Estimated total</span>
        <span>
          {formatCurrency(
            lines.reduce((sum, row) => sum + row.amount, 0),
            currency,
          )}
        </span>
      </div>
      <p className="mt-1 text-xs text-on-surface-variant">
        Saved on this till. Remove draft items before closing the shift.
      </p>
    </div>
  );
  return (
    <>
      <header className="flex items-center justify-between px-6 py-4">
        <div>
          <h2 className="text-xl font-semibold">Items</h2>
          <p className="text-sm text-on-surface-variant">
            Open shift · {opening}
          </p>
        </div>
        <Button
          variant="ghost"
          disabled={busy || scanning || lines.length > 0 || !!initial.error}
          onClick={closeShift}
        >
          Close shift
        </Button>
      </header>
      {(error || initial.error) && (
        <p
          role="alert"
          className="bg-error-container px-6 py-2 text-on-error-container"
        >
          {error || initial.error}
        </p>
      )}
      <p role="status" className="px-6 text-sm text-on-surface-variant">
        {scanning ? "Looking up barcode…" : notice}
      </p>
      <SellingWorkspace
        items={items}
        query={query}
        onQueryChange={changeQuery}
        currency={currency}
        view="list"
        isLoading={loading}
        scannerEnabled={!busy && !initial.error}
        onScan={scan}
        onAddItem={(item) => {
          try {
            add(item);
          } catch (err) {
            report(err);
          }
        }}
        mobileCart={basket}
        cartQuantity={lines.reduce((sum, row) => sum + row.qty, 0)}
      >
        <aside className="hidden min-h-0 border-l border-outline-variant xl:block">
          {basket}
        </aside>
      </SellingWorkspace>
    </>
  );
}
