import { useRef, useState } from "react";
import { dismissCatalogueSearchAfterAdd } from "../pos/catalogueSearchKeyboard";
import { CartLineSummary } from "../pos/components/CartLineSummary";
import { useUiFeedbackStore } from "../pos/stores/uiFeedbackStore";
import { Button } from "../../components/ui/Button";
import { StockItemWorkspace, StockSelectedItems } from "./StockItemWorkspace";
import { stockQty } from "./stockFormatting";
import { newRequestDraft } from "./requestDraft";
import {
  initialReceiptSelection,
  receiptLineState,
  receiptLimitError,
  type AcceptedQuantity,
  type ReceiptSelection,
} from "./receiving";
import type { StockEntryDetails } from "./types";

export function ReceiveStockDialog({
  transfer,
  busy,
  online,
  error,
  onClose,
  onReceive,
}: {
  transfer: StockEntryDetails;
  busy: boolean;
  online: boolean;
  error: string;
  onClose: () => void;
  onReceive: (quantities: AcceptedQuantity[], key: string) => void;
}) {
  const [query,setQuery]=useState("");
  const showToast = useUiFeedbackStore(state => state.showToast);
  const [review,setReview]=useState(false);
  const [removed,setRemoved]=useState<Record<string,boolean>>({});
  const [selectionError,setSelectionError]=useState("");
  const [confirmed,setConfirmed]=useState<{selection:ReceiptSelection;removed:Record<string,boolean>}|null>(null);
  const rows = transfer.items.filter((row) => row.remaining_qty > 0);
  const [selection, setSelection] = useState(() =>
    initialReceiptSelection(rows)
  );
  const [key] = useState(() => newRequestDraft().key);
  const [expanded, setExpanded] = useState<Record<string, boolean>>({});
  const lineRefs = useRef<Record<string, HTMLDivElement | null>>({});
  const states = rows.map((row) => receiptLineState(row, selection[row.name]));
  const accepted = states.filter((row) => row.stock > 0).length;
  const invalid = !accepted || states.some((row) => row.error);
  const update = (name: string, change: Partial<ReceiptSelection[string]>) => {
    const row = rows.find(item => item.name === name);
    if (!row) return;
    const issue = receiptLimitError(row, { ...selection[name], ...change });
    if (issue) {
      showToast({ type: "error", message: issue });
      return;
    }
    setSelection((current) => ({
      ...current,
      [name]: { ...current[name], ...change },
    }));
    setSelectionError("");
  };

  const save = () => onReceive(rows.map((row,index)=>({
    source_row:row.name,qty:states[index].qty,uom:selection[row.name].uom,
    allocations:states[index].stock>0?selection[row.name].allocations:[],
  })),key);
  const restore = (name:string) => {
    if(!removed[name])return;
    const row=rows.find(row=>row.name===name);
    if(!row)return;
    const dismissSearch = dismissCatalogueSearchAfterAdd();
    setRemoved(current=>({...current,[name]:false}));
    setSelection(current=>({...current,...initialReceiptSelection([row])}));
    dismissSearch();
  };
  if (review) return <div className="retail-theme fixed inset-0 z-[80] flex items-center justify-center bg-surface-container-low text-on-surface sm:p-6">
    <section aria-label="Receipt draft review" className="flex h-full w-full flex-col overflow-hidden bg-surface sm:h-auto sm:max-h-[calc(100dvh-3rem)] sm:max-w-3xl sm:rounded-xl sm:border sm:border-outline-variant">
    <header className="flex shrink-0 items-center justify-between gap-3 border-b border-outline-variant p-4">
      <div className="min-w-0"><h1 className="text-lg font-semibold">Receipt draft</h1><p className="break-words text-sm text-on-surface-variant">{transfer.name} · {transfer.warehouse}</p></div>
      <Button variant="ghost" disabled={busy} onClick={()=>setReview(false)}>Edit items</Button>
    </header>
    <div className="min-h-0 flex-1 overflow-y-auto p-4 sm:flex-initial">
      <StockSelectedItems rows={rows.flatMap((row,index)=>states[index].stock>0?[{key:row.name,name:row.item_name,code:row.item_code,qty:selection[row.name].qty,uom:selection[row.name].uom}]:[])}/>
      {error && <p role="alert" className="mt-4 text-error">{error}</p>}
      {!online && <p role="alert">Reconnect to save this receipt.</p>}
    </div>
    <footer className="flex shrink-0 justify-end gap-3 border-t border-outline-variant p-4 pb-[max(1rem,env(safe-area-inset-bottom))]">
      <Button variant="ghost" disabled={busy} onClick={onClose}>Cancel</Button>
      <Button disabled={busy||!online||invalid} onClick={save}>{busy?"Saving…":"Save"}</Button>
    </footer>
  </section></div>;
  return <StockItemWorkspace title="Receive stock" warehouse={transfer.warehouse}
    items={rows.filter(row=>[row.item_code,row.item_name].some(value=>value.toLowerCase().includes(query.toLowerCase()))).map(row=>({
      catalogue_key:row.name,stock_info_disabled:true,item_code:row.item_code,item_name:rows.filter(other=>other.item_code===row.item_code).length>1?`${row.item_name} · Line ${rows.indexOf(row)+1}`:row.item_name,stock_uom:row.stock_uom,actual_qty:row.remaining_qty,is_stock_item:true,
    }))} loading={false} query={query} onQuery={setQuery} count={rows.filter(row=>!removed[row.name]).length}
    error={selectionError || error} onAdd={item=>{if(item.catalogue_key)restore(item.catalogue_key);}} onScan={async value=>{
      const matches=rows.filter(row=>row.item_code===value || row.serial_no?.split("\n").includes(value));
      if(matches.length===1){restore(matches[0].name);setSelectionError("");}
      else setSelectionError(matches.length?"Multiple transfer lines match. Select the intended item.":"No transferred item matches this code or serial.");
    }} onCancel={()=>{if(confirmed){setSelection(structuredClone(confirmed.selection));setRemoved({...confirmed.removed});setSelectionError("");setReview(true);}else onClose();}} disabled={busy} onConfirm={()=>{
      if(invalid){
        const index=states.findIndex((state,i)=>!!state.error && !removed[rows[i].name]);
        if(index>=0){
          const name=rows[index].name;
          setExpanded(current=>({...current,[name]:true}));
          requestAnimationFrame(()=>{
            const line=lineRefs.current[name];
            line?.scrollIntoView?.({block:"center"});
            line?.querySelector<HTMLInputElement>("input:not(:disabled)")?.focus();
          });
        }else setSelectionError("Select at least one item to receive.");
        return;
      }
      setConfirmed({selection:structuredClone(selection),removed:{...removed}});setSelectionError("");setReview(true);
    }}>
                {rows.map((row, index) => {
              const choice = selection[row.name];
              const state = states[index];
              if (removed[row.name]) return null;
              return (
                <div
                  key={row.name}
                  ref={element=>{lineRefs.current[row.name]=element;}}
                  className="border-b border-outline-variant last:border-b-0"
                >
                  <CartLineSummary
                    lineId={row.name}
                    quantityErrorId={state.error ? `receive-error-${index}` : undefined}
                    item={{row_name:row.name,item_code:row.item_code,item_name:row.item_name,qty:Number(choice.qty),uom:choice.uom,rate:0,amount:0}}
                    disabled={busy}
                    expanded={!!expanded[row.name] || !!state.error}
                    onToggle={row.tracking?.length ? () => setExpanded(current=>({...current,[row.name]:!current[row.name]})) : undefined}
                    onRemove={()=>{setRemoved(current=>({...current,[row.name]:true}));update(row.name,{qty:"0",allocations:[]});}}
                    onUpdateQty={async (_id,qty)=>{
                      const stock=qty*(choice.uom===row.stock_uom?1:row.conversion_factor||1);
                      const tracking=row.tracking||[];
                      update(row.name,{qty:String(qty),...(stock===0?{allocations:tracking.length?[]:undefined}:tracking.length===1&&!tracking[0].serial_no?{allocations:[{...tracking[0],qty:stock}]}:{})});
                    }}
                    unitPicker={<select
                      data-sale-unit
                      aria-label={`Receipt UOM for ${row.item_name}`}
                      value={choice.uom} disabled={busy || row.uom===row.stock_uom}
                      className="h-11 max-w-40 rounded-lg border border-outline-variant bg-surface px-2 text-sm disabled:text-on-surface-variant"
                      onChange={event=>{
                        const uom=event.target.value;
                        const stock=Number(choice.qty)*(choice.uom===row.stock_uom?1:row.conversion_factor||1);
                        update(row.name,{uom,qty:String(stock/(uom===row.stock_uom?1:row.conversion_factor||1))});
                      }}
                    ><option value={row.uom}>{row.uom}</option>{row.uom!==row.stock_uom&&<option value={row.stock_uom}>{row.stock_uom}</option>}</select>}
                    financials={<div className="ml-auto text-right text-xs tabular-nums text-on-surface-variant">
                      <p>In transit: {stockQty(row.remaining_qty)} {row.stock_uom}</p>
                      <p>Remaining: {state.error?"—":`${stockQty(state.left)} ${row.stock_uom}`}</p>
                    </div>}
                  />
                  {state.error && <p role="alert" id={`receive-error-${index}`} className="mb-3 text-xs text-error">{state.error}</p>}
                  {row.tracking?.length ? (
                    <div id={`cart-item-details-${row.name}`} hidden={!expanded[row.name] && !state.error} className="mb-3 min-w-0 rounded-lg bg-surface-container-low p-3">
                    <fieldset disabled={busy}>
                      <p className="mb-2 text-xs text-on-surface-variant">
                        Only stock still in transit is listed. Changing these
                        selections updates the accepted quantity.
                      </p>
                      <div className="max-h-64 overflow-y-auto rounded-md border border-outline-variant divide-y divide-outline-variant">
                        {row.tracking.map((part, partIndex) => {
                          const selected = choice?.allocations?.find(
                            (value) =>
                              value.batch_no === part.batch_no &&
                              value.serial_no === part.serial_no
                          );
                          const select = (qty: number) => {
                            const allocations = (
                              choice?.allocations || []
                            ).filter(
                              (value) =>
                                value.batch_no !== part.batch_no ||
                                value.serial_no !== part.serial_no
                            );
                            if (qty !== 0) allocations.push({ ...part, qty });
                            update(row.name, {
                              allocations,
                              qty: String(
                                Number(
                                  allocations
                                    .reduce(
                                      (total, value) => total + value.qty,
                                      0
                                    )
                                    .toFixed(row.stock_precision ?? 6)
                                )
                              ),
                              uom: row.stock_uom,
                            });
                          };
                          return (
                            <label
                              key={partIndex}
                              className="flex items-center justify-between gap-3 px-3 py-2 text-sm"
                            >
                              <span className="min-w-0 break-words">
                                {part.serial_no
                                  ? `Serial: ${part.serial_no}`
                                  : `Batch: ${part.batch_no}`}
                                {part.serial_no && part.batch_no ? (
                                  <span className="block text-xs text-on-surface-variant">
                                    Batch: {part.batch_no}
                                  </span>
                                ) : null}
                              </span>
                              {part.serial_no ? (
                                <input
                                  type="checkbox"
                                  checked={Boolean(selected)}
                                  onChange={(event) =>
                                    select(event.target.checked ? 1 : 0)
                                  }
                                  aria-label={`Receive serial ${part.serial_no}`}
                                  className="size-5 accent-primary"
                                />
                              ) : (
                                <span className="flex shrink-0 items-center gap-2">
                                  <span className="text-xs text-on-surface-variant">
                                    of {stockQty(part.qty)}
                                  </span>
                                  <input
                                    type="number"
                                    min="0"
                                    max={part.qty}
                                    step="any"
                                    value={selected?.qty ?? 0}
                                    onChange={(event) =>
                                      select(
                                        event.target.value === ""
                                          ? 0
                                          : Number(event.target.value)
                                      )
                                    }
                                    aria-label={`Accepted quantity from batch ${part.batch_no}`}
                                    aria-invalid={!!state.error}
                                    aria-describedby={state.error ? `receive-error-${index}` : undefined}
                                    className={`h-touch w-28 rounded-md border ${state.error ? "border-error" : "border-outline-variant"} bg-surface px-3 text-right`}
                                  />
                                </span>
                              )}
                            </label>
                          );
                        })}
                      </div>
                    </fieldset>
                    </div>
                  ) : null}
                </div>
              );
            })}
  </StockItemWorkspace>;
}
