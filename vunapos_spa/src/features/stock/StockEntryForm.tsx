import { Fragment, useCallback, useId, useRef, useState, type ReactNode } from "react";
import { dismissCatalogueSearchAfterAdd } from "../pos/catalogueSearchKeyboard";
import { useStockCatalogue } from "./useStockCatalogue";
import {TrackingPicker, type Allocation} from "./StockTrackingPicker";
import { StockItemWorkspace, StockSelectedItems } from "./StockItemWorkspace";
import { CartLineSummary } from "../pos/components/CartLineSummary";
import { ArrowLeft, Plus } from "lucide-react";
import { useFrappeGetCall, useFrappePostCall } from "frappe-react-sdk";
import { Button } from "../../components/ui/Button";
import { SearchSelect } from "../../components/ui/SearchSelect";
import { ValidatedField } from "../../components/ui/ValidatedField";
import { unwrapVunaResponse } from "../../services/vunaApi";
import { stockFieldClass } from "./stockFormatting";
import { navigateToEntries } from "./navigation";

type Field = {
  name: string;
  label: string;
  type: string;
  options: string;
  required: boolean;
  section: string;
  column: number;
  tab: string;
  tab_id: string;
  section_id: string;
  in_list_view: boolean;
  columns: number;
};
type Values = Record<string, string>;
type Schema = {
  warehouse: string;
  types: string[];
  header: Field[];
  row: Field[];
};
type Saved = {
  name: string;
  modified: string;
  docstatus: number;
  can_submit: boolean;
};
const prefix = "vunapos.api.stock.";

function Link({
  f,
  value,
  change,
  child,
  compact,
}: {
  f: Field;
  value: string;
  change: (v: string) => void;
  child: boolean;
  compact?: boolean;
}) {
  const id = useId();
  const [query, search] = useState<string | null>(null);
  const item = child && f.name === "item_code";
  const { data, error, mutate } = useFrappeGetCall<{
    message: { value: string; label?: string }[];
  }>(
    "frappe.desk.search.search_link",
    {
      doctype: f.options,
      txt: query || "",
      reference_doctype: child ? "Stock Entry Detail" : "Stock Entry",
      link_fieldname: f.name,
      filters: JSON.stringify(
        item
          ? {
              disabled: 0,
              is_stock_item: 1,
              has_variants: 0,
            }
          : {}
      ),
    },
    query === null ? null : ["repack-link", child, f.name, f.options, query],
    { keepPreviousData: false }
  );
  return (
    <div className="min-w-0 text-sm">
      <label htmlFor={id} className={compact ? "sr-only" : undefined}>
        {f.label}
        {f.required && " *"}
      </label>
      <SearchSelect
        id={id}
        value={value}
        options={data?.message || []}
        onSelect={change}
        onQuery={search}
        searchLabel={`Search ${f.label}`}
        placeholder={`Select ${f.label}`}
        listLabel={f.label}
        emptyLabel="No matches."
        loading={!data && !error}
        error={!!error}
        retry={() => void mutate()}
        clearable={!f.required}
      />
    </div>
  );
}

function Control({
  f,
  values,
  update,
  child = false,
  compact = false,
}: {
  f: Field;
  values: Values;
  update: (v: Values) => void;
  child?: boolean;
  compact?: boolean;
}) {
  const value = values[f.name] || "",
    change = (v: string) => update({ ...values, [f.name]: v });
  if (f.type === "Link")
    return (
      <Link
        f={f}
        value={value}
        change={change}
        child={child}
        compact={compact}
      />
    );
  const common = {
    className: stockFieldClass + " w-full",
    required: f.required,
    value,
    onChange: (e: { target: { value: string } }) => change(e.target.value),
  };
  return (
    <label className="grid gap-1 text-sm">
      <span className={compact ? "sr-only" : ""}>
        {f.label}
        {f.required ? " *" : ""}
      </span>
      <ValidatedField>{f.type === "Check" ? (
        <input
          type="checkbox"
          checked={value === "1"}
          onChange={(e) => change(e.target.checked ? "1" : "0")}
        />
      ) : f.type === "Select" ? (
        <select {...common}>
          <option value="" />
          {f.options
            .split("\n")
            .filter(Boolean)
            .map((v) => (
              <option key={v}>{v}</option>
            ))}
        </select>
      ) : ["Small Text", "Text"].includes(f.type) ? (
        <textarea rows={2} {...common} />
      ) : (
        <input
          {...common}
          type={
            f.type === "Date"
              ? "date"
              : ["Int", "Float"].includes(f.type)
              ? "number"
              : "text"
          }
          step={f.type === "Int" ? 1 : "any"}
        />
      )}</ValidatedField>
    </label>
  );
}

function by<T, K>(rows: T[], key: (v: T) => K) {
  const groups = new Map<K, T[]>();
  for (const row of rows) {
    const k = key(row);
    if (!groups.has(k)) groups.set(k, []);
    groups.get(k)!.push(row);
  }
  return [...groups.values()];
}
function MetaSections({
  fields,
  render,
}: {
  fields: Field[];
  render: (f: Field) => ReactNode;
}) {
  return (
    <>
      {by(fields, (f) => f.section_id).map((section) => (
        <section key={section[0].section_id} className="space-y-3">
          {section[0].section && (
            <h2 className="font-semibold">{section[0].section}</h2>
          )}
          <div className="grid gap-4 sm:grid-flow-col sm:auto-cols-fr">
            {by(section, (f) => f.column).map((column) => (
              <div key={column[0].column} className="min-w-0 space-y-3">
                {column.map((f) => (
                  <Fragment key={f.name}>{render(f)}</Fragment>
                ))}
              </div>
            ))}
          </div>
        </section>
      ))}
    </>
  );
}
type Choice = { name: string; purpose: string; layout: string | null };
type EntrySchema = Schema & {
  choices: Choice[];
  warehouses: string[];
  currency: string;
};
type Item = {
  image?: string;
  actual_qty?: number;
  has_batch_no?: number;
  has_serial_no?: number;
  name: string;
  item_name: string;
  item_group?: string;
  stock_uom: string;
  uoms?: { uom: string; conversion_factor: number }[];
  rate: number | null;
};
type Line = Item & {
  row_id?: string;
  quantity_locked?: boolean;
  autoTrack?: boolean;
  tracking?: Allocation[];
  uom: string;
  warehouse: string;
  qty: string;
  manual?: string;
  extra: Values;
};
const factor = (r: Line) => r.uoms?.find(u => u.uom === r.uom)?.conversion_factor ?? 1;
export type EntryDraft = {mapped_return?:boolean; name:string; modified:string; type:string; source:string; target:string; inputs:Line[]; outputs:Line[]; values:Values};
const unitRate = (r: Line) => r.rate == null ? null : r.rate * factor(r);


function EntryItemSelector({ title, warehouse, initial, other, profile, entryName, fields, currency, single, manual, inward, derived, onConfirm, onCancel }: {
  title: string; warehouse: string; initial: Line[]; other: Line[]; profile: string; entryName?: string; fields: Field[];
  currency: string; single?: boolean; manual: boolean; inward: boolean; derived?: number | null; onConfirm: (rows: Line[]) => void; onCancel: () => void;
}) {
  const [rows, setRows] = useState(() => structuredClone(initial));
  const [query, setQuery] = useState(""), [error, setError] = useState(""), [busy, setBusy] = useState(false);
  const [expanded, setExpanded] = useState<string | null>(null);
  const lock = useRef(false);
  const { call: load } = useFrappePostCall(prefix + "stock_entry_items");
  const fetchPage=useCallback(async(start:number,page_length:number)=>unwrapVunaResponse<Item[]>(await load({pos_profile:profile,warehouse,query,name:entryName,start,page_length})),[load,profile,warehouse,query,entryName]);
  const catalogue=useStockCatalogue(JSON.stringify([profile,warehouse,query,entryName]),fetchPage);
  const {items}=catalogue;
  const { call: scanLookup } = useFrappePostCall(prefix + "stock_entry_items");
  const add = (item: Item) => {
    if (other.some(row => row.name === item.name)) { setError("This item is already in another section. Choose a different item."); return; }
    if (single && rows.length && !rows.some(row => row.name === item.name)) { setError("Choose one finished item. Remove the current item first."); return; }
    const dismissSearch = dismissCatalogueSearchAfterAdd();
    setRows(current => current.some(row => row.name === item.name) ? current.map(row => row.name === item.name ? { ...row, qty: String(Number(row.qty) + 1) } : row)
      : [...current, { ...item, autoTrack: !inward, uom: item.stock_uom, warehouse, qty: "1", extra: {} }]);
    setError("");
    dismissSearch();
  };
  const scan = async (barcode: string) => {
    if (lock.current || !barcode.trim()) return;
    lock.current = true; setBusy(true);
    try {
      const found = unwrapVunaResponse<Item[]>(await scanLookup({ pos_profile: profile, warehouse, query: barcode.trim(), name: entryName }));
      const item = found.find(row => row.name === barcode.trim()) || (found.length === 1 ? found[0] : undefined);
      if (!item) throw Error("No exact item or barcode match. Search and choose an item.");
      add(item);
    } catch (cause) { setError(cause instanceof Error ? cause.message : "Unable to scan this item."); }
    finally { lock.current = false; setBusy(false); }
  };
  const manualValuation = derived !== undefined ? !single && rows.length > 1 : manual;
  const money = (value: number | null) => value == null ? "—" : currency + " " + value.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  const patch = (name: string, changes: Partial<Line>) => setRows(current => current.map(row => row.name === name ? { ...row, ...changes } : row));
  return <StockItemWorkspace title={title} warehouse={warehouse} items={items.map(item => ({ ...item, rate: undefined, item_code: item.name, is_stock_item: true }))} query={query} onQuery={setQuery}
    loading={catalogue.loading && !items.length} error={error} pagination={catalogue} onAdd={item => { const original = items.find(row => row.name === item.item_code); if (original) add(original); }} onScan={scan}
    count={rows.length} disabled={busy} onCancel={onCancel} onConfirm={() => {
      if (rows.some(row => !Number.isFinite(Number(row.qty)) || Number(row.qty) <= 0)) { setError("Enter a positive quantity for each item."); return; }
      onConfirm(rows);
    }}>
    {rows.map((row, index) => {
      const rate = manualValuation && row.manual ? Number(row.manual) : derived !== undefined ? rows.length !== 1 || derived == null ? null : derived / Number(row.qty) : row.warehouse === warehouse ? unitRate(row) : null;
      const open = expanded === row.name;
      return <div key={row.name} data-cart-row-id={row.name} data-last-added={index === rows.length - 1 || undefined} className="border-b border-outline-variant">
        <CartLineSummary lineId={row.name} lastAdded={index === rows.length - 1} expanded={open} onToggle={() => setExpanded(open ? null : row.name)}
          item={{ row_name: row.name, item_code: row.name, item_name: row.item_name, qty: Number(row.qty), uom: row.uom, rate: 0, amount: 0 }}
          financials={null} unitPicker={<select data-sale-unit aria-label={"UOM for " + row.name} className="h-11 max-w-40 rounded-lg border border-outline-variant bg-surface px-2 text-sm" value={row.uom} onChange={event => patch(row.name, { uom: event.target.value, manual: undefined })}>{(row.uoms || [{ uom: row.stock_uom }]).map(unit => <option key={unit.uom}>{unit.uom}</option>)}</select>}
          onUpdateQty={async (_id, qty) => patch(row.name, { qty: String(qty) })} onRemove={() => setRows(current => current.filter(item => item.name !== row.name))}/>
        {!!(row.has_batch_no || row.has_serial_no) && <div className="pb-2"><TrackingPicker key={warehouse + ":" + row.qty + ":" + row.uom} row={row} required={Number(row.qty) * factor(row)} warehouse={warehouse} inward={inward}
          change={(tracking, automatic) => setRows(current => current.map(item => item.name === row.name && (!automatic || item.autoTrack) ? { ...item, tracking, autoTrack: automatic } : item))}/></div>}
        {open && <div id={"cart-item-details-" + row.name} className="space-y-3 rounded-lg bg-surface-container-low p-3">
          <p className="text-xs text-on-surface-variant">Estimated valuation · {money(rate)} / {row.uom}</p>
          {manualValuation && <label className="block text-sm">Valuation rate<input className={stockFieldClass + " w-full"} aria-label={"Valuation rate for " + row.name} type="number" min="0" step="any" value={row.manual ?? ""} onChange={event => patch(row.name, { manual: event.target.value })}/></label>}
          <MetaSections fields={fields} render={field => <Control f={field} values={row.extra} child update={extra => patch(row.name, { extra })}/>}/>
        </div>}
        {!open && (manualValuation || fields.some(field => field.required)) && <button type="button" className="min-h-11 text-sm text-primary" onClick={() => setExpanded(row.name)}>Valuation / item details</button>}
      </div>;
    })}
  </StockItemWorkspace>;
}

export function StockEntryForm({
  profile,
  close,
  draft,
  onSaved,
}: {
  profile: string;
  close: () => void;
  draft?: EntryDraft;
  onSaved?: () => void;
}) {
  const { data, error, mutate } = useFrappeGetCall(
    prefix + "stock_entry_form",
    { pos_profile: profile, name: draft?.name },
    ["stock-entry-form", profile, draft?.name]
  );
  const { call: create } = useFrappePostCall(prefix + (draft ? "update_stock_entry" : "create_stock_entry"));
  const typeId = useId();
  const [selected, choose] = useState(draft?.type ?? ""),
    [source, setSource] = useState<string | undefined>(draft?.source),
    [target, setTarget] = useState<string | undefined>(draft?.target);
  const [selecting, setSelecting] = useState<"inputs" | "outputs" | null>(null);
  const [inputs, setInputs] = useState<Line[]>(draft?.inputs ?? []),
    [outputs, setOutputs] = useState<Line[]>(draft?.outputs ?? []),
    [values, setValues] = useState<Values>(draft?.values ?? {});
  const [message, setMessage] = useState(""),
    [busy, setBusy] = useState(false);
  const [attemptedSave, setAttemptedSave] = useState(false);
  const formRef = useRef<HTMLFormElement>(null);
  const revealError = () => requestAnimationFrame(() => {
    const section = formRef.current?.querySelector<HTMLElement>('[data-stock-invalid="true"]');
    section?.scrollIntoView?.({ block: "center" });
    section?.querySelector<HTMLButtonElement>("button:not(:disabled)")?.focus();
  });
  const lock = useRef(false);
  let schema: EntrySchema | undefined,
    problem = error?.message;
  try {
    if (data) schema = unwrapVunaResponse<EntrySchema>(data);
  } catch (e) {
    problem = (e as Error).message;
  }
  const choice = schema?.choices.find((t) => t.name === selected);
  const layout = choice?.layout,
    from = source ?? schema?.warehouse ?? "",
    to = target ?? (layout === "transfer" ? "" : schema?.warehouse ?? "");
  const trackingIncomplete = (r: Line) => (r.has_batch_no || r.has_serial_no) &&
    (!r.tracking?.length || r.tracking.some(p => !(p.qty>0) || (r.has_batch_no && (!r.has_serial_no || layout === "receipt" || outputs.includes(r)) && !p.batch_no?.trim()) || (r.has_serial_no && !p.serial_no?.trim())) ||
     Math.abs(r.tracking.reduce((s,p)=>s+p.qty,0) - Number(r.qty)*factor(r)) > 1e-8);
  const remarks = schema?.header.find((f) => f.name === "remarks");
  const needsDesk = schema?.header.some(
    (f) =>
      f.required && !["remarks", "stock_entry_type", "items"].includes(f.name)
  );
  const extraRow =
    schema?.row.filter(
      (f) =>
        !["item_code", "qty", "s_warehouse", "t_warehouse"].includes(f.name)
    ) || [];
  const warehouseSelect = (
    label: string,
    value: string,
    change: (v: string) => void
  ) => (
    <label className="grid gap-1 text-sm">
      {label} *
      <ValidatedField><select
        className={stockFieldClass}
        required
        disabled={draft?.mapped_return}
        value={value}
        onChange={(e) => change(e.target.value)}
      >
        <option value="">Choose warehouse</option>
        {schema?.warehouses.map((w) => (
          <option key={w}>{w}</option>
        ))}
      </select></ValidatedField>
    </label>
  );
  async function save() {
    if (!choice || lock.current) return;
    setAttemptedSave(true);
    if (
      !inputs.length ||
      (layout === "conversion" && !outputs.length) ||
      [...inputs, ...outputs].some((r) => !(Number(r.qty) > 0))
    ) {
      setMessage("Add a stock item with a positive quantity to each table.");
      revealError();
      return;
    }
    const incomplete = draft?.mapped_return ? undefined : [...inputs,...outputs].find(trackingIncomplete);
    if (incomplete) { setMessage(`Complete the batch or serial selection for ${incomplete.item_name}: ${Number(incomplete.qty)*factor(incomplete)} ${incomplete.stock_uom} required.`); revealError(); return; }
    lock.current = true;
    setBusy(true);
    setMessage("");
    const lines = (rows: Line[], manual = false) =>
      rows.map((r) => ({
        ...(draft?.mapped_return ? {row_id:r.row_id} : r.extra),
        item_code: r.name,
        qty: Number(r.qty),
        uom: r.uom,
        ...(r.has_serial_no || r.has_batch_no ? {tracking:r.tracking ?? []} : {}),
        ...(manual && r.manual ? { manual_rate: Number(r.manual) } : {}),
      }));
    try {
      const saved = unwrapVunaResponse<Saved>(
        await create({
          pos_profile: profile,
          ...(draft && { name: draft.name, modified: draft.modified }),
          stock_entry_type: choice.name,
          source: layout === "receipt" ? "" : from,
          target: layout === "issue" ? "" : to,
          inputs: lines(inputs, layout === "receipt"),
          outputs: lines(outputs, outputs.length > 1),
          values,
        })
      );
      if (draft) { onSaved?.(); return; }
      close();
      navigateToEntries(saved.name);
    } catch (e) {
      setMessage((e as Error).message || "Could not save stock entry.");
    } finally {
      lock.current = false;
      setBusy(false);
    }
  }
  const usable =
    schema?.header.some((f) => f.name === "items") &&
    ["qty", "item_code"].every((k) => schema?.row.some((f) => f.name === k));
  const inputTitle = layout === "conversion" ? choice?.purpose === "Manufacture" ? "Consumed materials" : "Consumed items"
    : layout === "issue" ? "Outgoing items" : layout === "receipt" ? "Incoming items"
    : choice?.purpose === "Material Transfer for Manufacture" ? "Materials to transfer" : "Items to transfer";
  const outputTitle = choice?.purpose === "Manufacture" ? "Finished goods" : "Produced items";
  const derived = outputs.length === 1 && inputs.length && inputs.every(row => row.rate != null && row.warehouse === from)
    ? inputs.reduce((sum, row) => sum + Number(row.qty) * row.rate! * factor(row), 0) : null;
  if (selecting && schema) return <EntryItemSelector title={selecting === "inputs" ? inputTitle : outputTitle}
    warehouse={selecting === "inputs" ? layout === "receipt" ? to : from : to} initial={selecting === "inputs" ? inputs : outputs} other={selecting === "inputs" ? outputs : inputs}
    profile={profile} entryName={draft?.name} currency={schema.currency} fields={extraRow} single={selecting === "outputs" && choice?.purpose === "Manufacture"}
    manual={selecting === "inputs" ? layout === "receipt" : choice?.purpose === "Repack" && outputs.length > 1}
    inward={selecting === "outputs" || layout === "receipt"} derived={selecting === "outputs" ? derived : undefined}
    onCancel={() => setSelecting(null)} onConfirm={rows => { if (selecting === "inputs") setInputs(rows); else setOutputs(rows); setSelecting(null); }}/>;
  return (
    <main data-focused-workflow className="mx-auto h-full min-h-0 w-full max-w-5xl overflow-y-auto overscroll-contain p-5 space-y-5">
      <button
        type="button"
        onClick={close}
        className="flex items-center gap-2 text-sm"
      >
        <ArrowLeft size={16} /> {draft ? "Back to entry" : "Back to stock"}
      </button>
      <h1 className="text-xl font-semibold">{draft ? "Edit " + draft.name : "New stock entry"}</h1>
      {problem ? (
        <p role="alert">
          {problem} <button onClick={() => void mutate()}>Retry</button>
        </p>
      ) : !schema ? (
        <p>Loading stock entry…</p>
      ) : needsDesk && !draft ? (
        <p>
          This site requires additional stock entry fields.{" "}
          <a className="underline" href="/desk/stock-entry/new">
            Create in Desk
          </a>
        </p>
      ) : (
        <form
          ref={formRef}
          onSubmit={(e) => {
            e.preventDefault();
            void save();
          }}
        >
          <fieldset disabled={busy} className="space-y-6">
            <div className="text-sm">
              <label htmlFor={typeId}>Stock entry type</label>
              <SearchSelect
                id={typeId}
                placeholder="Select stock entry type"
                searchLabel="Search stock entry types"
                listLabel="Stock entry types"
                emptyLabel="No matching stock entry types."
                disabled={!!draft || !schema.choices.length}
                options={schema.choices.map((c) => ({ value: c.name }))}
                value={selected}
                onSelect={(name) => {
                  if (name === selected) return;
                  if (
                    (inputs.length ||
                      outputs.length ||
                      Object.keys(values).length) &&
                    !window.confirm(
                      "Change stock entry type and discard the current rows and details?"
                    )
                  )
                    return;
                  choose(name);
                  setInputs([]);
                  setOutputs([]);
                  setValues({});
                  setSource(undefined);
                  setTarget(undefined);
                  setMessage("");
                }}
              />
            </div>
            {!choice ? (
              schema.choices.length ? null : (
                <p>No permitted stock entry types.</p>
              )
            ) : !layout || !usable ? (
              <p>
                This entry requires the full ERPNext form.{" "}
                <a className="underline" href="/desk/stock-entry">
                  Open Stock Entry in Desk
                </a>
              </p>
            ) : (
              <>
                <div className="grid gap-4 sm:grid-cols-2">
                  {layout !== "receipt" &&
                    warehouseSelect("Source warehouse", from, v=>{setSource(v); setInputs(rs=>rs.map(r=>({...r,tracking:[],autoTrack:true})));})}
                  {layout !== "issue" &&
                    warehouseSelect("Target warehouse", to, v=>{setTarget(v); if(layout==="receipt") setInputs(rs=>rs.map(r=>({...r,tracking:[]}))); setOutputs(rs=>rs.map(r=>({...r,tracking:[]})));})}
                </div>
                {(["inputs", ...(layout === "conversion" ? ["outputs"] : [])] as ("inputs" | "outputs")[]).map(section => {
                  const rows = section === "inputs" ? inputs : outputs;
                  const warehouse = section === "outputs" || layout === "receipt" ? to : from;
                  const incomplete = attemptedSave && !draft?.mapped_return ? rows.find(trackingIncomplete) : undefined;
                  const invalid = attemptedSave && (!rows.length || rows.some(row => !(Number(row.qty) > 0)) || !!incomplete);
                  return <section key={section} data-stock-invalid={invalid} className="space-y-2">
                    <div className="flex items-center justify-between gap-3"><h2 className="font-semibold">{section === "inputs" ? inputTitle : outputTitle}</h2>
                      {!draft?.mapped_return && <Button type="button" className="gap-2" disabled={!warehouse} onClick={() => setSelecting(section)}><Plus size={16}/>Add items</Button>}</div>
                    {draft?.mapped_return ? rows.map((row,index) => <label key={row.row_id} className="flex items-center justify-between gap-3 border-b border-outline-variant py-3 text-sm">
                      <span>{row.item_name}<span className="block text-xs text-on-surface-variant">{row.name} · {row.uom}{row.quantity_locked ? " · Approved tracking retained" : ""}</span></span>
                      <input aria-label={"Quantity for " + row.item_name} type="number" inputMode="decimal" min="0" step="any" disabled={row.quantity_locked} value={row.qty}
                        className="min-h-11 w-28 rounded-lg border border-outline-variant bg-surface px-3 text-right"
                        onChange={e=>setInputs(previous=>previous.map((r,i)=>i===index?{...r,qty:e.target.value}:r))}/>
                    </label>) : <StockSelectedItems rows={rows.map(row => ({ key: row.name, name: row.item_name, code: row.name, qty: row.qty, uom: row.uom }))}/>}
                    {invalid && <p role="alert" className="text-sm text-error">{!rows.length ? "Add at least one item." : incomplete ? `Complete batches / serials for ${incomplete.item_name}. Open Add items to correct it.` : "Enter a positive quantity for each item. Open Add items to correct it."}</p>}
                  </section>;
                })}
                {remarks && (
                  <Control f={remarks} values={values} update={setValues} />
                )}
                <div className="flex justify-end border-t border-outline-variant pt-4">
                  <Button type="submit" disabled={busy}>
                    {busy ? "Saving…" : "Save"}
                  </Button>
                </div>
              </>
            )}
          </fieldset>
        </form>
      )}
      {message && (
        <p role="alert" className="text-error">
          {message}
        </p>
      )}
    </main>
  );
}
