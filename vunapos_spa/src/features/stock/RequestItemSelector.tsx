import { useCallback, useRef, useState } from "react";
import { dismissCatalogueSearchAfterAdd } from "../pos/catalogueSearchKeyboard";
import { useStockCatalogue } from "./useStockCatalogue";
import { useFrappePostCall } from "frappe-react-sdk";
import { CartLineSummary } from "../pos/components/CartLineSummary";
import { StockItemWorkspace } from "./StockItemWorkspace";
import { addRequestLine } from "./requestDraft";
import { stockMethods, type RequestLine, type StockItem } from "./types";
import { unwrapVunaResponse } from "../../services/vunaApi";

export function RequestItemSelector({ profile, warehouse, initial, atTop, onCancel, onConfirm }: {
  profile: string; warehouse: string; initial: RequestLine[]; atTop: boolean; onCancel: () => void; onConfirm: (rows: RequestLine[]) => void;
}) {
  const [rows, setRows] = useState(() => structuredClone(initial));
  const [query, setQuery] = useState("");
  const [busy, setBusy] = useState(false), [error, setError] = useState("");
  const lock = useRef(false);
  const { call: load } = useFrappePostCall(stockMethods.catalogue);
  const { call: scanItem } = useFrappePostCall(stockMethods.scanRequestItem);
  const fetchPage=useCallback(async(start:number,page_length:number)=>unwrapVunaResponse<StockItem[]>(await load({pos_profile:profile,query,start,page_length})),[load,profile,query]);
  const catalogue=useStockCatalogue(JSON.stringify([profile,warehouse,query]),fetchPage);
  const {items,loading}=catalogue;
  const add = (item: StockItem, uom?: string | null) => {
    const dismissSearch = dismissCatalogueSearchAfterAdd();
    setRows(current => addRequestLine(current, item, atTop, uom));
    dismissSearch();
  };
  const scan = async (barcode: string) => {
    if (lock.current || !barcode.trim()) return;
    lock.current = true; setBusy(true);
    try { const result = unwrapVunaResponse<{ item: StockItem; uom?: string | null }>(await scanItem({ pos_profile: profile, barcode })); add(result.item, result.uom); setError(""); setQuery(""); }
    catch (cause) { setError(cause instanceof Error ? cause.message : "Unable to scan this item."); }
    finally { lock.current = false; setBusy(false); }
  };
  return <StockItemWorkspace title="Requested items" warehouse={warehouse} items={items.map(item => ({ ...item, is_stock_item: true }))} loading={loading && !items.length} query={query} onQuery={setQuery} error={error}
    pagination={catalogue}
    onAdd={item => { const original = items.find(row => row.item_code === item.item_code); if (original) add(original); }} onScan={scan} onCancel={onCancel}
    onConfirm={() => { if (rows.some(row => !Number.isFinite(row.qty) || row.qty <= 0)) { setError("Enter a positive quantity for each item."); return; } onConfirm(rows); }} count={rows.length} disabled={busy}>
    {rows.map((row, index) => <div key={row.item.item_code + ":" + index} data-cart-row-id={index} data-last-added={index === (atTop ? 0 : rows.length - 1) || undefined} className="border-b border-outline-variant">
      <CartLineSummary lineId={String(index)} financials={null} lastAdded={index === rows.length - 1}
        item={{ row_name: String(index), item_code: row.item.item_code, item_name: row.item.item_name, qty: row.qty, uom: row.uom, rate: 0, amount: 0 }}
        unitPicker={<select data-sale-unit className="h-11 max-w-40 rounded-lg border border-outline-variant bg-surface px-2 text-sm" aria-label={"UOM for " + row.item.item_code} value={row.uom} onChange={event => setRows(current => current.map((line, i) => i === index ? { ...line, uom: event.target.value } : line))}>{row.item.uoms.map(unit => <option key={unit.uom}>{unit.uom}</option>)}</select>}
        onUpdateQty={async (_id, qty) => setRows(current => current.map((line, i) => i === index ? { ...line, qty } : line))}
        onRemove={() => setRows(current => current.filter((_, i) => i !== index))}/>
    </div>)}
  </StockItemWorkspace>;
}
