import { useEffect, useRef, useState } from "react";
import { useFrappeGetCall, useFrappePostCall } from "frappe-react-sdk";
import { Button } from "../../components/ui/Button";
import { ConfirmDialog } from "../../components/ui/ConfirmDialog";
import { LinkCombobox } from "../../components/ui/LinkCombobox";
import { unwrapVunaResponse } from "../../services/vunaApi";
import { StockActionMenu } from "../stock/StockDocumentUi";
import { StockStatus } from "../stock/stockUi";
import { StockSelectedItems } from "../stock/StockItemWorkspace";
import { ReturnItemSelector } from "./ReturnItemSelector";
import { ReturnDocument } from "./ReturnDocument";
import { navigateToEntries } from "../stock/navigation";

const api = "vunapos.api.return_requests.";
type Props = {
  posProfile: string;
  context: "Customer" | "Depot";
  sourceDoctype: string;
  sourceName: string;
  online: boolean;
  initialName?: string;
  startCreate?: boolean;
  onClose?: () => void;
};
type Source = {
  document_type: string;
  source_document: string;
  pickup_address?: string;
};
export type Item = {
  source_document_type: string;
  source_document: string;
  source_item: string;
  item_code: string;
  item_name: string;
  batch_no?: string;
  serial_no?: string;
  requested_return_qty: number;
  uom: string;
  stock_uom?: string;
  conversion_factor?: number;
  return_reason_notes?: string;
};
type Request = {
  can_create_stock_entry?: boolean;
  stock_entries?: { name: string; docstatus: number; can_open: boolean }[];
  stock_notices?: string[];
  name: string;
  modified: string;
  status: string;
  state?: string;
  workflow?: string | null;
  docstatus: number;
  items: Item[];
  sources: Source[];
  return_warehouse: string;
  delivery_method: string;
  can_edit: boolean;
  can_submit: boolean;
  actions: { action: string; next_state: string; next_docstatus?: number }[];
};
function itemKey(row: Item) {
  return JSON.stringify([
    row.source_document_type,
    row.source_document,
    row.source_item,
    row.batch_no || "",
  ]);
}
function RequestRow({
  row,
  disabled,
  onOpen,
}: {
  row: { name: string; status: string };
  disabled: boolean;
  onOpen: (name: string) => void;
}) {
  return (
    <button
      className="flex min-h-11 w-full items-center justify-between gap-2 border-b border-outline-variant py-2 text-left text-sm"
      disabled={disabled}
      onClick={() => onOpen(row.name)}
    >
      <span>{row.name}</span>
      <span>{row.status}</span>
    </button>
  );
}
function params(p: Props) {
  return {
    pos_profile: p.posProfile,
    context: p.context,
    source_doctype: p.sourceDoctype,
    source_name: p.sourceName,
  };
}
function errorText(error: unknown) {
  return error instanceof Error
    ? error.message
    : "Unable to load or save this return request.";
}

function ReturnLink({
  props,
  field,
  value,
  onChange,
  disabled,
  label,
}: {
  props: Props;
  field: string;
  value: string;
  onChange: (value: string) => void;
  disabled: boolean;
  label: string;
}) {
  const [query, setQuery] = useState("");
  const call = useFrappeGetCall<unknown>(api + "options", {
    ...params(props),
    field,
    query,
  });
  let options: { name: string }[] = [],
    error = "";
  try {
    if (call.data) options = unwrapVunaResponse(call.data);
  } catch (e) {
    error = errorText(e);
  }
  return (
    <LinkCombobox
      label={label}
      inputLabel={label}
      placeholder={`Search ${label.toLowerCase()}`}
      listLabel={label}
      openLabel={`Choose ${label.toLowerCase()}`}
      clearLabel={`Clear ${label.toLowerCase()}`}
      emptyLabel="No matches"
      options={options.map((row) => ({ value: row.name, label: row.name }))}
      selected={value ? { value, label: value } : undefined}
      loading={call.isLoading}
      disabled={disabled}
      error={error || (call.error ? "Unable to load options" : undefined)}
      onRetry={() => void call.mutate()}
      onSelect={onChange}
      onSearchChange={setQuery}
    />
  );
}

/** Same request editor for customer invoices and depot receipts; no direct refunds. */
export function ReturnRequests(props: Props) {
  const cap = useFrappeGetCall<unknown>(api + "capabilities", params(props));
  let enabled = false;
  try {
    if (cap.data)
      enabled = Boolean(
        unwrapVunaResponse<{ customer: boolean; depot: boolean }>(cap.data)[
          props.context === "Customer" ? "customer" : "depot"
        ],
      );
  } catch {
    /* Optional integration remains hidden when unavailable. */
  }
  return enabled || props.initialName || props.startCreate ? (
    <Requests key={`${props.posProfile}:${props.sourceName}`} {...props} />
  ) : null;
}

function Requests(props: Props) {
  const list = useFrappeGetCall<unknown>(api + "for_source", params(props));
  const preview = useFrappePostCall(api + "preview");
  const getDetails = useFrappePostCall(api + "details");
  const save = useFrappePostCall(api + "save");
  const action = useFrappePostCall(api + "perform_action");
  const createStock = useFrappePostCall(api + "create_stock_entry");
  const loadMore = useFrappePostCall(api + "for_source");
  const [extra, setExtra] = useState<{ name: string; status: string }[]>([]);
  const [lastPage, setLastPage] = useState<number | null>(null);
  const [open, setOpen] = useState(false);
  const [selecting, setSelecting] = useState(false);
  const [busy, setBusy] = useState(false);
  const running = useRef(false);
  const [error, setError] = useState("");
  const [items, setItems] = useState<Item[]>([]);
  const [sources, setSources] = useState<Source[]>([]);
  const [qty, setQty] = useState<string[]>([]);
  const [serials, setSerials] = useState<string[]>([]);
  const [reason, setReason] = useState("");
  const [warehouse, setWarehouse] = useState("");
  const [method, setMethod] = useState("");
  const [key, setKey] = useState("");
  const [record, setRecord] = useState<Request | null>(null);
  const [editing, setEditing] = useState<Request | null>(null);
  const [confirmAction, setConfirmAction] = useState<string | null>(null);
  const initialOpened = useRef(false);
  useEffect(() => {
    if (
      (props.initialName || props.startCreate) &&
      props.online &&
      !initialOpened.current
    ) {
      initialOpened.current = true;
      if (props.initialName) handleView(props.initialName);
      else create();
    }
  });
  let rows: { name: string; status: string }[] = [],
    listError = "";
  try {
    if (list.data) rows = unwrapVunaResponse(list.data);
  } catch (e) {
    listError = errorText(e);
  }
  async function run(fn: () => Promise<void>) {
    if (running.current || !props.online) return;
    running.current = true;
    setBusy(true);
    setError("");
    try {
      await fn();
    } catch (e) {
      setError(errorText(e));
    } finally {
      running.current = false;
      setBusy(false);
    }
  }
  function create() {
    setRecord(null);
    setEditing(null);
    setItems([]);
    setSources([]);
    setKey("");
    setOpen(true);
    void run(async () => {
      const value = unwrapVunaResponse<{ items: Item[]; sources: Source[] }>(
        await preview.call(params(props)),
      );
      setItems(value.items);
      setSources(value.sources);
      setQty(value.items.map(() => "0"));
      setSerials(value.items.map((row) => row.serial_no || ""));
      setReason("");
      setWarehouse("");
      setMethod("");
      setKey(crypto.randomUUID());
      setSelecting(true);
    });
  }
  function editDraft() {
    if (!record) return;
    const current = record;
    void run(async () => {
      const value = unwrapVunaResponse<{ items: Item[]; sources: Source[] }>(
        await preview.call({ ...params(props), name: current.name }),
      );
      const prior = new Map(current.items.map((row) => [itemKey(row), row]));
      if (
        current.items.some(
          (row) => !value.items.some((item) => itemKey(item) === itemKey(row)),
        )
      )
        throw new Error(
          "Some requested items are no longer available. Review the request in Transport before editing.",
        );
      setItems(
        value.items.map((row) => ({
          ...row,
          return_reason_notes: prior.get(itemKey(row))?.return_reason_notes,
        })),
      );
      setQty(
        value.items.map((row) =>
          String(prior.get(itemKey(row))?.requested_return_qty || 0),
        ),
      );
      setSerials(
        value.items.map(
          (row) => prior.get(itemKey(row))?.serial_no || row.serial_no || "",
        ),
      );
      setSources(
        value.sources.map((row) => ({
          ...row,
          pickup_address:
            current.sources.find(
              (source) =>
                source.document_type === row.document_type &&
                source.source_document === row.source_document,
            )?.pickup_address || row.pickup_address,
        })),
      );
      setReason("");
      setWarehouse(current.return_warehouse);
      setMethod(current.delivery_method);
      setEditing(current);
      setRecord(null);
    });
  }
  function handleView(name: string) {
    setRecord(null);
    setEditing(null);
    setItems([]);
    setOpen(true);
    void run(async () => {
      setRecord(
        unwrapVunaResponse<Request>(
          await getDetails.call({ pos_profile: props.posProfile, name }),
        ),
      );
    });
  }
  function submitDraft() {
    void run(async () => {
      if (
        qty.some(
          (value) => !Number.isFinite(Number(value)) || Number(value) < 0,
        )
      )
        throw new Error("Enter valid, non-negative return quantities.");
      const selected = items.flatMap((row, i) =>
        Number(qty[i]) > 0
          ? [
              {
                ...row,
                qty: Number(qty[i]),
                reason: reason.trim() || row.return_reason_notes || "",
                serial_no: serials[i],
              },
            ]
          : [],
      );
      if (
        !selected.length ||
        selected.some((row) => !row.reason.trim()) ||
        !warehouse ||
        !method
      )
        throw new Error(
          "Select items, enter a reason, and choose the return warehouse and delivery method.",
        );
      if (
        selected.some(
          (row) =>
            !Number.isFinite(row.qty) || row.qty > row.requested_return_qty,
        )
      )
        throw new Error(
          "Return quantities cannot exceed the available quantities.",
        );
      setRecord(
        unwrapVunaResponse<Request>(
          await save.call({
            ...params(props),
            items: selected,
            return_warehouse: warehouse,
            delivery_method: method,
            pickup_addresses: props.context === "Customer" ? sources : [],
            ...(editing
              ? { name: editing.name, modified: editing.modified }
              : { idempotency_key: key }),
          }),
        ),
      );
      setEditing(null);
      setExtra([]);
      setLastPage(null);
      void list.mutate();
    });
  }
  function transition(selected: string) {
    if (!record) return;
    void run(async () => {
      setRecord(
        unwrapVunaResponse<Request>(
          await action.call({
            pos_profile: props.posProfile,
            name: record.name,
            action: selected,
            modified: record.modified,
          }),
        ),
      );
      setConfirmAction(null);
      void list.mutate();
    });
  }
  if (selecting)
    return (
      <ReturnItemSelector
        items={items}
        quantities={qty}
        serialNumbers={serials}
        source={props.sourceName}
        disabled={busy || !props.online}
        onCancel={() => setSelecting(false)}
        onConfirm={(quantities, serialNumbers) => {
          setQty(quantities);
          setSerials(serialNumbers);
          setSelecting(false);
          setError("");
        }}
      />
    );
  return (
    <section className="border-t border-outline-variant py-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 className="text-sm font-semibold">Return requests</h3>
        <Button
          variant="outline"
          disabled={busy || !props.online}
          onClick={create}
        >
          Request return
        </Button>
      </div>
      {(listError || list.error) && (
        <p role="alert" className="text-error">
          {listError || "Unable to load return requests."}
          <Button variant="ghost" onClick={() => void list.mutate()}>
            Retry
          </Button>
        </p>
      )}
      {!open && error && (
        <p role="alert" className="text-error">
          {error}
        </p>
      )}
      {list.isLoading ? (
        <p role="status">Loading requests…</p>
      ) : rows.length === 0 && !listError && !list.error ? (
        <p className="py-2 text-sm text-on-surface-variant">
          No return requests.
        </p>
      ) : (
        [...rows.slice(0, 20), ...extra].map((row) => (
          <RequestRow
            key={row.name}
            row={row}
            disabled={busy || !props.online}
            onOpen={handleView}
          />
        ))
      )}
      {(lastPage ?? rows.length) > 20 && (
        <Button
          variant="ghost"
          disabled={busy || !props.online}
          onClick={() =>
            void run(async () => {
              const page = unwrapVunaResponse<
                { name: string; status: string }[]
              >(
                await loadMore.call({
                  ...params(props),
                  start: 20 + extra.length,
                }),
              );
              setExtra([...extra, ...page.slice(0, 20)]);
              setLastPage(page.length);
            })
          }
        >
          Show more requests
        </Button>
      )}
      {open && (
        <ReturnDocument
          title={record?.name || editing?.name || "Return request"}
          source={props.sourceName}
          busy={busy}
          onBack={() => {
            if (!running.current) {
              setOpen(false);
              setError("");
              props.onClose?.();
            }
          }}
          actions={
            record ? (
              <>
                {record.can_create_stock_entry && (
                  <Button
                    disabled={busy || !props.online}
                    onClick={() =>
                      void run(async () => {
                        const updated = unwrapVunaResponse<Request>(await createStock.call({
                          pos_profile: props.posProfile, name: record.name, modified: record.modified,
                        }));
                        setRecord(updated);
                        const drafts = updated.stock_entries?.filter(entry => entry.docstatus === 0) || [];
                        if (drafts.length === 1 && drafts[0].can_open) {
                          setOpen(false);
                          props.onClose?.();
                          navigateToEntries(drafts[0].name, false, true);
                        }
                        void list.mutate();
                      })
                    }
                  >
                    Create material transfer
                  </Button>
                )}
                {record.can_edit && (
                  <Button
                    variant="outline"
                    disabled={busy || !props.online}
                    onClick={editDraft}
                  >
                    Edit draft
                  </Button>
                )}
                <StockActionMenu
                  actions={record.actions}
                  disabled={busy || !props.online}
                  onChoose={(row) => {
                    if (
                      record.actions.find((a) => a.action === row.action)
                        ?.next_docstatus === 2
                    )
                      setConfirmAction(row.action);
                    else transition(row.action);
                  }}
                />
                {record.can_submit && (
                  <Button
                    disabled={busy || !props.online}
                    onClick={() => transition("submit")}
                  >
                    Submit request
                  </Button>
                )}
              </>
            ) : (
              <Button
                disabled={busy || !props.online || !items.length}
                onClick={submitDraft}
              >
                Save
              </Button>
            )
          }
        >
          {error && (
            <p
              role="alert"
              className="rounded-md bg-error-container p-3 text-on-error-container"
            >
              {error}
            </p>
          )}
          {!props.online && (
            <p role="alert">
              Reconnect to continue. Your request is still here.
            </p>
          )}
          {record ? (
            <>
              <StockStatus
                status={record.state || record.status}
                workflow={!!record.workflow}
              />
              {record.stock_notices?.map((notice) => (
                <p
                  key={notice}
                  role="status"
                  className="text-sm text-on-surface-variant"
                >
                  {notice}
                </p>
              ))}
              {!!record.stock_entries?.length && (
                <section className="border-b border-outline-variant pb-3">
                  <h2 className="text-sm font-semibold">Material transfers</h2>
                  {record.stock_entries.map((entry) => (
                    <div
                      key={entry.name}
                      className="flex items-center justify-between gap-3 py-2"
                    >
                      {entry.can_open ? (
                        <Button
                          variant="ghost"
                          onClick={() =>
                            navigateToEntries(entry.name, entry.docstatus === 1, entry.docstatus === 0)
                          }
                        >
                          {entry.name}
                        </Button>
                      ) : (
                        <span>{entry.name}</span>
                      )}
                      <StockStatus
                        status={entry.docstatus === 1 ? "Submitted" : "Draft"}
                      />
                    </div>
                  ))}
                </section>
              )}
              <StockSelectedItems
                rows={record.items.map((row, i) => ({
                  key: String(i),
                  name: row.item_name,
                  code: row.item_code,
                  qty: row.requested_return_qty,
                  uom: row.uom,
                }))}
              />
              {record.items.map((row, i) => (
                <p key={i} className="text-sm text-on-surface-variant">
                  {row.item_name} · {row.return_reason_notes}
                  {row.batch_no ? ` · Batch ${row.batch_no}` : ""}
                  {row.serial_no ? ` · Serials ${row.serial_no}` : ""}
                </p>
              ))}
              <dl className="grid gap-4 border-t border-outline-variant py-4 text-sm sm:grid-cols-2">
                <div>
                  <dt className="text-on-surface-variant">Return warehouse</dt>
                  <dd>{record.return_warehouse}</dd>
                </div>
                <div>
                  <dt className="text-on-surface-variant">Delivery method</dt>
                  <dd>{record.delivery_method}</dd>
                </div>
                {record.sources.map((source) => (
                  <div key={source.source_document}>
                    <dt className="text-on-surface-variant">
                      {source.source_document}
                    </dt>
                    <dd>{source.pickup_address || source.document_type}</dd>
                  </div>
                ))}
              </dl>
            </>
          ) : (
            <>
              <div className="flex items-center justify-between gap-3">
                <h2 className="text-sm font-semibold">Items to return</h2>
                <Button
                  variant="outline"
                  disabled={busy || !props.online || !items.length}
                  onClick={() => setSelecting(true)}
                >
                  {qty.some((value) => Number(value) > 0)
                    ? "Edit items"
                    : "Add items"}
                </Button>
              </div>
              <StockSelectedItems
                rows={items.flatMap((row, i) =>
                  Number(qty[i]) > 0
                    ? [
                        {
                          key: String(i),
                          name: row.item_name,
                          code: row.item_code,
                          qty: qty[i],
                          uom: row.uom,
                        },
                      ]
                    : [],
                )}
              />
              {items.flatMap((row, i) =>
                Number(qty[i]) > 0 &&
                (row.batch_no || serials[i] || row.return_reason_notes)
                  ? [
                      <p key={i} className="text-sm text-on-surface-variant">
                        {row.item_name}
                        {row.batch_no ? ` · Batch ${row.batch_no}` : ""}
                        {serials[i] ? ` · Serials ${serials[i]}` : ""}
                        {row.return_reason_notes
                          ? ` · ${row.return_reason_notes}`
                          : ""}
                      </p>,
                    ]
                  : [],
              )}
              <div className="grid gap-4 border-t border-outline-variant py-4 sm:grid-cols-2">
                <label className="block text-sm sm:col-span-2">
                  {editing ? "Replace reasons (optional)" : "Reason"}
                  <textarea
                    required={!editing}
                    maxLength={1000}
                    value={reason}
                    onChange={(e) => setReason(e.target.value)}
                    disabled={busy || !props.online}
                    className="mt-1 min-h-32 w-full rounded-md border border-outline-variant bg-surface p-2 sm:min-h-0"
                  />
                </label>
                <ReturnLink
                  props={props}
                  field="return_warehouse"
                  label="Return warehouse"
                  value={warehouse}
                  onChange={setWarehouse}
                  disabled={busy || !props.online}
                />
                <ReturnLink
                  props={props}
                  field="delivery_method"
                  label="Delivery method"
                  value={method}
                  onChange={setMethod}
                  disabled={busy || !props.online}
                />
                {props.context === "Customer" &&
                  sources.map((source, i) => (
                    <ReturnLink
                      key={source.source_document}
                      props={props}
                      field="pickup_address"
                      label={`Pickup address · ${source.source_document}`}
                      value={source.pickup_address || ""}
                      disabled={busy || !props.online}
                      onChange={(value) =>
                        setSources(
                          sources.map((row, j) =>
                            j === i ? { ...row, pickup_address: value } : row,
                          ),
                        )
                      }
                    />
                  ))}
              </div>
            </>
          )}
        </ReturnDocument>
      )}
      <ConfirmDialog
        isOpen={!!confirmAction}
        title="Confirm return action"
        description={`Apply ${confirmAction || ""} to ${record?.name || ""}?`}
        danger
        confirmLabel={confirmAction || "Confirm"}
        loading={busy}
        onCancel={() => setConfirmAction(null)}
        onConfirm={() => confirmAction && transition(confirmAction)}
      />
    </section>
  );
}
