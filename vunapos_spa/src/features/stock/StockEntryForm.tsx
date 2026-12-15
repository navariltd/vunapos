import { Fragment, useId, useRef, useState, type ReactNode } from "react";
import {TrackingPicker, type Allocation} from "./StockTrackingPicker";
import { StockItemCode } from "./StockItemCode";
import { ArrowLeft, X } from "lucide-react";
import { useFrappeGetCall, useFrappePostCall } from "frappe-react-sdk";
import { Button } from "../../components/ui/Button";
import { SearchSelect } from "../../components/ui/SearchSelect";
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
      {f.type === "Check" ? (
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
      )}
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
  autoTrack?: boolean;
  tracking?: Allocation[];
  uom: string;
  warehouse: string;
  qty: string;
  manual?: string;
  extra: Values;
};
const factor = (r: Line) => r.uoms?.find(u => u.uom === r.uom)?.conversion_factor ?? 1;
export type EntryDraft = {name:string; modified:string; type:string; source:string; target:string; inputs:Line[]; outputs:Line[]; values:Values};
const unitRate = (r: Line) => r.rate == null ? null : r.rate * factor(r);


function ItemTable({
  title,
  warehouse,
  rows,
  update,
  profile,
  currency,
  entryName,
  single,
  derived,
  fields,
  manual = false,
  inward = false,
}: {
  title: string;
  warehouse: string;
  rows: Line[];
  update: React.Dispatch<React.SetStateAction<Line[]>>;
  profile: string;
  currency: string;
  entryName?: string;
  single?: boolean;
  derived?: number | null;
  fields: Field[];
  manual?: boolean;
  inward?: boolean;
}) {
  const [query, search] = useState<string | null>(null);
  const id = useId();
  const { data, error, mutate } = useFrappeGetCall(
    prefix + "stock_entry_items",
    { pos_profile: profile, warehouse, query: query || "", name: entryName },
    query !== null && warehouse
      ? ["stock-entry-items", profile, warehouse, query, entryName]
      : null,
    { keepPreviousData: false }
  );
  let items: Item[] = [],
    problem = error?.message;
  try {
    if (data) items = unwrapVunaResponse<Item[]>(data);
  } catch (e) {
    problem = (e as Error).message;
  }
  const [active, setActive] = useState(0);
  const lookup = useRef(0);
  const add = (item: Item) => {
    update(
      rows.some((r) => r.name === item.name)
        ? rows.map((r) =>
            r.name === item.name ? { ...r, qty: String(Number(r.qty) + 1) } : r
          )
        : [...rows, { ...item, autoTrack:!inward, uom: item.stock_uom, warehouse, qty: "1", extra: {} }]
    );
    search("");
    lookup.current++;
    setActive(0);
  };
  const format = (n: number | null) =>
    n == null
      ? "—"
      : n.toLocaleString(undefined, {
          minimumFractionDigits: 2,
          maximumFractionDigits: 2,
        });
  const amounts = rows.map((r) =>
    manual && r.manual
      ? Number(r.manual) * Number(r.qty)
      : derived !== undefined
      ? derived
      : r.rate == null || r.warehouse !== warehouse
      ? null
      : r.rate * factor(r) * Number(r.qty)
  );
  const total = amounts.every((n): n is number => n != null)
    ? amounts.reduce((a, b) => a + b, 0)
    : null;
  return (
    <section className="space-y-2">
      <h2 className="font-semibold">
        {title}{" "}
        <span className="text-sm font-normal text-on-surface-variant">
          {warehouse}
        </span>
      </h2>
      <div className="overflow-x-auto">
        <table className="w-full min-w-[32rem] text-left text-sm">
          <thead className="border-y border-outline-variant text-on-surface-variant">
            <tr>
              {["Item", "Qty", "UOM", "Est. rate", "Est. amount", ""].map(
                (s, i) => (
                  <th
                    key={i}
                    className={
                      "py-2 pr-3 font-medium " +
                      (i === 3 || i === 4 ? "text-right" : "")
                    }
                  >
                    {s}
                  </th>
                )
              )}
            </tr>
          </thead>
          <tbody>
            {rows.map((r, i) => (
              <Fragment key={r.name}>
                <tr className="border-b border-outline-variant">
                  <th scope="row" className="py-2 pr-3 font-medium">
                    <span className="block leading-5 [overflow-wrap:anywhere]">{r.item_name}</span>
                    <div className="flex min-h-7 items-center gap-x-1.5 whitespace-nowrap text-xs font-normal text-on-surface-variant">
                      <StockItemCode code={r.name} />
                      {!!(r.has_batch_no || r.has_serial_no) && <TrackingPicker key={warehouse + ":" + r.qty + ":" + r.uom}
                        row={r} required={Number(r.qty)*factor(r)} warehouse={warehouse} inward={inward}
                        change={(tracking, automatic)=>update(current=>current.map(x=>x.name===r.name && (!automatic || x.autoTrack) ? {...x,tracking,autoTrack:automatic} : x))} />}
                    </div>
                  </th>
                  <td>
                    <input
                      aria-label={"Quantity for " + r.name}
                      className={stockFieldClass + " w-20"}
                      type="number"
                      min="0"
                      step="any"
                      required
                      value={r.qty}
                      onChange={(e) =>
                        update(
                          rows.map((x, j) =>
                            i === j ? { ...x, qty: e.target.value } : x
                          )
                        )
                      }
                    />
                  </td>
                  <td><select className={stockFieldClass} aria-label={"UOM for " + r.name} value={r.uom}
                    onChange={e => update(rows.map((x,j) => i === j ? {...x, uom:e.target.value, manual:undefined} : x))}>
                    {(r.uoms ?? [{uom:r.stock_uom}]).map(u => <option key={u.uom}>{u.uom}</option>)}
                  </select></td>
                  <td className="pr-3 text-right">
                    {manual ? (
                      <input
                        className={stockFieldClass + " w-24 text-right"}
                        aria-label={"Valuation rate for " + r.name}
                        type="number"
                        min="0"
                        step="any"
                        required={derived !== undefined}
                        placeholder={
                          r.warehouse === warehouse ? format(unitRate(r)) : "—"
                        }
                        value={r.manual ?? ""}
                        onChange={(e) =>
                          update(
                            rows.map((x, j) =>
                              i === j ? { ...x, manual: e.target.value } : x
                            )
                          )
                        }
                      />
                    ) : (
                      format(
                        derived !== undefined
                          ? derived != null && Number(r.qty) > 0
                            ? derived / Number(r.qty)
                            : null
                          : r.warehouse === warehouse
                          ? unitRate(r)
                          : null
                      )
                    )}
                  </td>
                  <td className="pr-3 text-right">{format(amounts[i])}</td>
                  <td>
                    <button
                      type="button"
                      aria-label={"Remove " + r.name}
                      title={"Remove " + r.name}
                      className="inline-flex size-9 cursor-pointer items-center justify-center rounded-md text-error transition-colors hover:bg-error-container hover:text-on-error-container focus-visible:outline-2 focus-visible:outline-error"
                      onClick={() => update(rows.filter((_, j) => j !== i))}
                    >
                      <X size={16} />
                    </button>
                  </td>
                </tr>
                {fields.length > 0 && (
                  <tr>
                    <td colSpan={6}>
                      <details
                        open={fields.some((f) => f.required) || undefined}
                      >
                        <summary>Item details</summary>
                        <MetaSections
                          fields={fields}
                          render={(f) => (
                            <Control
                              f={f}
                              values={r.extra}
                              child
                              update={(extra) =>
                                update(
                                  rows.map((x, j) =>
                                    i === j ? { ...x, extra } : x
                                  )
                                )
                              }
                            />
                          )}
                        />
                      </details>
                    </td>
                  </tr>
                )}
              </Fragment>
            ))}
          </tbody>
        </table>
      </div>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="w-full sm:max-w-sm">
          {(!single || !rows.length) && (
            <div
              onBlur={(e) => {
                if (!e.currentTarget.contains(e.relatedTarget as Node | null)) {
                  search(null);
                  lookup.current++;
                }
              }}
            >
              <input
                id={id}
                role="combobox"
                autoComplete="off"
                aria-autocomplete="list"
                aria-label={"Scan or search: " + title}
                aria-expanded={query !== null}
                aria-controls={id + "-items"}
                aria-activedescendant={
                  query !== null && items[active]
                    ? id + "-" + active
                    : undefined
                }
                className={stockFieldClass + " w-full"}
                placeholder="+ Scan or search item"
                disabled={!warehouse}
                value={query || ""}
                onFocus={() => search("")}
                onChange={(e) => {
                  search(e.target.value);
                  setActive(0);
                  lookup.current++;
                }}
                onKeyDown={(e) => {
                  if (e.key === "Escape") {
                    search(null);
                    lookup.current++;
                  }
                  if (e.key === "ArrowDown" || e.key === "ArrowUp") {
                    e.preventDefault();
                    if (query === null) search("");
                    else
                      setActive((i) =>
                        Math.max(
                          0,
                          Math.min(
                            items.length - 1,
                            i + (e.key === "ArrowDown" ? 1 : -1)
                          )
                        )
                      );
                  }
                  if (e.key === "Enter") {
                    e.preventDefault();
                    if (query && !data && !problem) {
                      const request = ++lookup.current;
                      const input = e.currentTarget;
                      void mutate()
                        .then((response) => {
                          if (
                            request !== lookup.current ||
                            !input.isConnected ||
                            input.value !== query ||
                            !response
                          )
                            return;
                          const item = unwrapVunaResponse<Item[]>(response)[0];
                          if (item) add(item);
                        })
                        .catch(() => {
                          /* The lookup control displays the request error. */
                        });
                    } else if (query !== null && items[active])
                      add(items[active]);
                  }
                }}
              />
              {query !== null && (
                <div
                  id={id + "-items"}
                  role="listbox"
                  aria-label={title}
                  className="max-h-48 overflow-auto rounded-md border border-outline-variant"
                >
                  {items.map((item, i) => (
                    <button
                      key={item.name}
                      id={id + "-" + i}
                      role="option"
                      aria-selected={active === i}
                      type="button"
                      tabIndex={-1}
                      className={
                        "block w-full px-3 py-2 text-left text-sm " +
                        (active === i ? "bg-surface-container-high" : "")
                      }
                      onMouseDown={(e) => e.preventDefault()}
                      onClick={() => add(item)}
                    >
                      <span className="block font-semibold">{item.name}</span>
                      <span className="block text-on-surface-variant">
                        {[
                          item.item_name !== item.name && item.item_name,
                          item.item_group,
                        ]
                          .filter(Boolean)
                          .join(" · ")}
                      </span>
                    </button>
                  ))}
                  {!items.length && (
                    <span className="block p-2 text-sm">
                      {problem
                        ? "Lookup failed"
                        : data
                        ? "No matching stock items."
                        : "Searching…"}
                    </span>
                  )}
                </div>
              )}
            </div>
          )}
          {problem && (
            <p role="alert">
              {problem}{" "}
              <button type="button" onClick={() => void mutate()}>
                Retry
              </button>
            </p>
          )}
        </div>
        {!!rows.length && (
          <span className="text-sm">
            Estimated total · {currency} {format(total)}
          </span>
        )}
      </div>
    </section>
  );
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
  const [inputs, setInputs] = useState<Line[]>(draft?.inputs ?? []),
    [outputs, setOutputs] = useState<Line[]>(draft?.outputs ?? []),
    [values, setValues] = useState<Values>(draft?.values ?? {});
  const [message, setMessage] = useState(""),
    [busy, setBusy] = useState(false);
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
      {label}
      <select
        className={stockFieldClass}
        required
        value={value}
        onChange={(e) => change(e.target.value)}
      >
        <option value="">Choose warehouse</option>
        {schema?.warehouses.map((w) => (
          <option key={w}>{w}</option>
        ))}
      </select>
    </label>
  );
  async function save() {
    if (!choice || lock.current) return;
    if (
      !inputs.length ||
      (layout === "conversion" && !outputs.length) ||
      [...inputs, ...outputs].some((r) => !(Number(r.qty) > 0))
    ) {
      setMessage("Add a stock item with a positive quantity to each table.");
      return;
    }
    const incomplete = [...inputs,...outputs].find(r => (r.has_batch_no || r.has_serial_no) &&
      (!r.tracking?.length || r.tracking.some(p => !(p.qty>0) || (r.has_batch_no && (!r.has_serial_no || layout === "receipt" || outputs.includes(r)) && !p.batch_no?.trim()) || (r.has_serial_no && !p.serial_no?.trim())) ||
       Math.abs(r.tracking.reduce((s,p)=>s+p.qty,0) - Number(r.qty)*factor(r)) > 1e-8));
    if (incomplete) { setMessage(`Complete the batch or serial selection for ${incomplete.item_name}: ${Number(incomplete.qty)*factor(incomplete)} ${incomplete.stock_uom} required.`); return; }
    lock.current = true;
    setBusy(true);
    setMessage("");
    const lines = (rows: Line[], manual = false) =>
      rows.map((r) => ({
        ...r.extra,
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
  return (
    <main data-focused-workflow className="mx-auto w-full max-w-5xl space-y-5 p-5">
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
                <ItemTable
                  title={
                    layout === "conversion"
                      ? "Items consumed"
                      : layout === "issue"
                      ? "Items to issue"
                      : layout === "receipt"
                      ? "Items to receive"
                      : "Items to transfer"
                  }
                  warehouse={layout === "receipt" ? to : from}
                  rows={inputs}
                  entryName={draft?.name}
                  update={setInputs}
                  profile={profile}
                  manual={layout === "receipt"}
                  inward={layout === "receipt"}
                  fields={extraRow}
                  currency={schema.currency}
                />
                {layout === "conversion" && (
                  <ItemTable
                    title="Items produced"
                    warehouse={to}
                    rows={outputs}
                    entryName={draft?.name}
                    update={setOutputs}
                    single={choice.purpose === "Manufacture"}
                    manual={outputs.length > 1}
                    inward
                    derived={
                      outputs.length === 1 &&
                      inputs.length &&
                      inputs.every(
                        (r) => r.rate != null && r.warehouse === from
                      )
                        ? inputs.reduce(
                            (sum, r) => sum + Number(r.qty) * r.rate! * factor(r),
                            0
                          )
                        : null
                    }
                    profile={profile}
                    fields={extraRow}
                    currency={schema.currency}
                  />
                )}
                {remarks && (
                  <Control f={remarks} values={values} update={setValues} />
                )}
                <div className="flex justify-end border-t border-outline-variant pt-4">
                  <Button type="submit" disabled={busy}>
                    {busy ? "Saving…" : draft ? "Save changes" : "Save draft"}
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
