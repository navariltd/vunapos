import { Fragment, useId, useRef, useState, type ReactNode } from "react";
import { ArrowLeft, Plus, X } from "lucide-react";
import { useFrappeGetCall, useFrappePostCall } from "frappe-react-sdk";
import { Button } from "../../components/ui/Button";
import { SearchSelect } from "../../components/ui/SearchSelect";
import { unwrapVunaResponse } from "../../services/vunaApi";
import { stockFieldClass } from "./stockFormatting";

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
              has_batch_no: 0,
              has_serial_no: 0,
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
  const { data: units } = useFrappeGetCall<{ message: { stock_uom: string } }>(
    "frappe.client.get_value",
    {
      doctype: "Item",
      filters: JSON.stringify({ name: values.item_code }),
      fieldname: "stock_uom",
    },
    child && f.name === "qty" && values.item_code
      ? ["repack-stock-uom", values.item_code]
      : null
  );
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
      {units?.message?.stock_uom && <small>{units.message.stock_uom}</small>}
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
export function RepackForm({
  profile,
  close,
}: {
  profile: string;
  close: () => void;
}) {
  const {
    data,
    error: loadError,
    mutate,
  } = useFrappeGetCall(prefix + "stock_entry_form", { pos_profile: profile }, [
    "stock-entry-form",
    profile,
  ]);
  const { call: create } = useFrappePostCall(prefix + "create_repack");
  const { call: submit } = useFrappePostCall(prefix + "submit_repack");
  const [currentTab, setTab] = useState("");
  const [expanded, setExpanded] = useState<number | null>(null);
  const [type, setType] = useState("");
  const [header, setHeader] = useState<Values>({});
  const [inputs, setInputs] = useState([
    { id: 0, values: { qty: "1" } as Values },
  ]);
  const nextId = useRef(1);
  const [output, setOutput] = useState<Values>({ qty: "1" });
  const [saved, setSaved] = useState<Saved>();
  const [busy, setBusy] = useState(false);
  const lock = useRef(false);
  const [error, setError] = useState("");
  let schema: Schema | undefined;
  let problem = loadError?.message;
  try {
    if (data) schema = unwrapVunaResponse<Schema>(data);
  } catch (e) {
    problem = (e as Error).message;
  }
  const selected = type || schema?.types[0] || "";
  async function save() {
    if (lock.current || (saved && !saved.can_submit)) return;
    if (
      !saved &&
      (inputs.some((r) => !r.values.item_code) || !output.item_code)
    ) {
      setError("Choose an item for every input and for the finished output.");
      setTab(schema?.header.find((f) => f.name === "items")?.tab_id || "");
      return;
    }
    lock.current = true;
    setBusy(true);
    setError("");
    try {
      const response = saved
        ? await submit({
            pos_profile: profile,
            name: saved.name,
            modified: saved.modified,
          })
        : await create({
            pos_profile: profile,
            stock_entry_type: selected,
            values: header,
            inputs: inputs.map((r) => r.values),
            output,
          });
      setSaved(unwrapVunaResponse<Saved>(response));
    } catch (e) {
      setError(
        e instanceof Error ? e.message : "Could not save the stock entry."
      );
    } finally {
      lock.current = false;
      setBusy(false);
    }
  }
  const tabs = by(schema?.header || [], (f) => f.tab_id);
  const tab = tabs.find((t) => t[0].tab_id === currentTab) || tabs[0] || [];
  function itemsGrid(field: Field) {
    if (!schema) return null;
    const columns = schema.row.filter((f) => f.in_list_view);
    const others = schema.row.filter((f) => !f.in_list_view);
    const renderRows = [...inputs, { id: -1, values: output }];
    return (
      <div className="space-y-2">
        <h3 className="text-sm font-medium">{field.label}</h3>
        <div className="overflow-x-auto rounded-md border border-outline-variant">
          <table className="w-full text-left text-sm">
            <thead className="bg-surface-container text-xs">
              <tr>
                <th className="p-2">No.</th>
                {columns.map((f) => (
                  <th
                    key={f.name}
                    className="p-2"
                    style={
                      f.columns ? { width: f.columns * 10 + "%" } : undefined
                    }
                  >
                    {f.label}
                    {f.required ? " *" : ""}
                  </th>
                ))}
                <th className="p-2">
                  <span className="sr-only">Row actions</span>
                </th>
              </tr>
            </thead>
            <tbody>
              {renderRows.map((r, i) => {
                const finished = r.id === -1;
                const update = (v: Values) =>
                  finished
                    ? setOutput(v)
                    : setInputs((rows) =>
                        rows.map((row) =>
                          row.id === r.id ? { ...row, values: v } : row
                        )
                      );
                const cell = (f: Field, compact = false) =>
                  f.name === "s_warehouse" || f.name === "t_warehouse" ? (
                    <span className="text-xs text-on-surface-variant">
                      {(f.name === "t_warehouse") === finished
                        ? schema!.warehouse
                        : "—"}
                    </span>
                  ) : (
                    <Control
                      f={f}
                      child
                      compact={compact}
                      values={r.values}
                      update={update}
                    />
                  );
                return (
                  <Fragment key={r.id}>
                    <tr className="border-t border-outline-variant">
                      <th scope="row" className="px-2 py-2 text-xs">
                        {i + 1}
                        <span className="block font-normal">
                          {finished ? "Output" : "Input"}
                        </span>
                      </th>
                      {columns.map((f) => (
                        <td
                          key={f.name}
                          className={
                            f.name === "item_code"
                              ? "min-w-44 p-2"
                              : "min-w-20 p-2"
                          }
                        >
                          {cell(f, true)}
                        </td>
                      ))}
                      <td className="p-2">
                        <div className="flex gap-2">
                          {others.length > 0 && (
                            <button
                              type="button"
                              aria-expanded={expanded === r.id}
                              onClick={() =>
                                setExpanded(expanded === r.id ? null : r.id)
                              }
                            >
                              Details
                            </button>
                          )}
                          {!saved && !finished && inputs.length > 1 && (
                            <button
                              type="button"
                              aria-label={`Remove input ${i + 1}`}
                              onClick={() =>
                                setInputs((rows) =>
                                  rows.filter((row) => row.id !== r.id)
                                )
                              }
                            >
                              <X size={16} />
                            </button>
                          )}
                        </div>
                      </td>
                    </tr>
                    {others.length > 0 &&
                      (expanded === r.id ||
                        others.some(
                          (f) =>
                            f.required &&
                            !r.values[f.name] &&
                            !["s_warehouse", "t_warehouse"].includes(f.name)
                        )) && (
                        <tr>
                          <td colSpan={columns.length + 2} className="p-3">
                            <MetaSections
                              fields={others}
                              render={(f) => cell(f)}
                            />
                          </td>
                        </tr>
                      )}
                  </Fragment>
                );
              })}
            </tbody>
          </table>
        </div>
        {!saved && (
          <Button
            variant="ghost"
            size="sm"
            onClick={() =>
              setInputs([
                ...inputs,
                { id: nextId.current++, values: { qty: "1" } },
              ])
            }
          >
            <Plus size={16} /> Add input row
          </Button>
        )}
      </div>
    );
  }
  return (
    <section className="h-full overflow-y-auto bg-surface px-4 py-4 sm:px-8">
      <form
        className="mx-auto max-w-4xl space-y-5 pb-12"
        onSubmit={(e) => {
          e.preventDefault();
          void save();
        }}
      >
        <header className="space-y-3 border-b border-outline-variant pb-4">
          <button
            type="button"
            className="inline-flex min-h-9 items-center gap-2 text-sm text-on-surface-variant hover:text-on-surface"
            disabled={busy}
            onClick={close}
          >
            <ArrowLeft size={16} /> Back to stock
          </button>
          <div className="flex flex-wrap items-center gap-3">
            <h1 className="text-xl font-semibold">
              {saved ? saved.name : "Repack stock"}
            </h1>
            {saved && (
              <span className="rounded bg-surface-container px-2 py-1 text-xs font-medium">
                {saved.docstatus ? "Submitted" : "Draft"}
              </span>
            )}
          </div>
          {schema && (
            <p className="text-sm text-on-surface-variant">
              {schema.warehouse}
              {schema.types.length === 1 && selected !== "Repack"
                ? " · " + selected
                : ""}
            </p>
          )}
        </header>
        {problem ? (
          <p role="alert">
            {problem}{" "}
            <Button variant="ghost" onClick={() => void mutate()}>
              Retry
            </Button>
          </p>
        ) : !schema ? (
          <p role="status">Loading form…</p>
        ) : !selected ? (
          <p>No permitted Repack stock entry types.</p>
        ) : !schema.header.some((f) => f.name === "items") ||
          !["qty", "item_code"].every((name) =>
            schema.row.some((f) => f.name === name)
          ) ? (
          <p role="alert">
            The fields needed to repack stock are not available in this layout.
            Open Stock Entry in Desk.
          </p>
        ) : (
          <>
            <div className="min-w-0 space-y-6">
              {tabs.length > 1 && (
                <nav
                  aria-label="Stock entry tabs"
                  className="flex gap-2 overflow-x-auto border-b border-outline-variant"
                >
                  {tabs.map((t) => (
                    <button
                      key={t[0].tab_id}
                      type="button"
                      aria-current={t === tab ? "page" : undefined}
                      onClick={() => setTab(t[0].tab_id)}
                      className={`shrink-0 px-3 py-2 text-sm ${
                        t === tab
                          ? "border-b-2 border-primary font-semibold"
                          : ""
                      }`}
                    >
                      {t[0].tab || "Details"}
                    </button>
                  ))}
                </nav>
              )}
              <fieldset disabled={busy || !!saved} className="space-y-5">
                <MetaSections
                  fields={tab}
                  render={(f) =>
                    f.name === "items" ? (
                      itemsGrid(f)
                    ) : f.name === "stock_entry_type" ? (
                      <label className="grid gap-1 text-sm">
                        {f.label}
                        <select
                          disabled={
                            schema.types.length === 1 || busy || !!saved
                          }
                          className={stockFieldClass}
                          value={selected}
                          onChange={(e) => setType(e.target.value)}
                        >
                          {schema.types.map((t) => (
                            <option key={t}>{t}</option>
                          ))}
                        </select>
                      </label>
                    ) : (
                      <Control f={f} values={header} update={setHeader} />
                    )
                  }
                />
              </fieldset>
            </div>
            {error && (
              <p role="alert" className="text-sm text-error">
                {error}
              </p>
            )}
            <footer className="flex flex-wrap items-center justify-between gap-3 border-t border-outline-variant pt-4">
              <div className="text-sm text-on-surface-variant">
                {!saved
                  ? "Saving a draft does not move stock."
                  : saved.docstatus
                  ? "Stock movement posted."
                  : saved.can_submit
                  ? "Draft saved. Submit to move stock."
                  : "Draft saved. An authorized user can continue in Desk."}
                {saved && (
                  <a
                    className="ml-2 underline"
                    href={`/desk/stock-entry/${encodeURIComponent(saved.name)}`}
                    target="_blank"
                    rel="noreferrer"
                  >
                    Open in Desk
                  </a>
                )}
              </div>
              {(!saved || saved.can_submit) && (
                <Button type="submit" disabled={busy}>
                  {busy
                    ? saved
                      ? "Submitting…"
                      : "Saving…"
                    : saved
                    ? "Submit stock entry"
                    : "Save draft"}
                </Button>
              )}
            </footer>
          </>
        )}
      </form>
    </section>
  );
}
