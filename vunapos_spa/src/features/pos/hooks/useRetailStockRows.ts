import { useEffect, useMemo, useState } from "react";
import { RETAIL_STOCK_COMMITTED } from "../retailStockEvents";

export type RetailReply = { mapping_revision: string | null; balances: Record<string, number | null> };
type Socket = { on(event: string, cb: (data?: unknown) => void): unknown; off(event: string, cb: (data?: unknown) => void): unknown };
type Read = (codes: string[], register: boolean) => Promise<RetailReply>;

// Each registration's opaque indices are relative to exactly this batch. Keep data
// from overlapping requests, a previous profile or a disposed search out of the UI.
export function watchRetailWindow(socket: Socket, codes: string[], read: Read, apply: (values: RetailReply["balances"]) => void, scope?:string) {
  const batches = Array.from({length: Math.ceil(codes.length / 200)}, (_,i) => codes.slice(i*200,i*200+200));
  const mappings = new Map<string,string[]>();
  const event = "vunapos_retail_stock_changed";
  const pending = new Set<string>();
  let active = true, running = false, register = true;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const schedule = () => {
    if (active && !running && timer === undefined) timer = setTimeout(drain, 100);
  };
  async function drain() {
    timer = undefined;
    running = true;
    try {
      while (active && (register || pending.size)) {
        const full = register;
        register = false;
        const reads = full ? batches : [Array.from(pending).slice(0,200)];
        if (full) pending.clear();
        for (const batch of reads) {
          if (!active) break;
          if (!full) for (const code of batch) pending.delete(code);
          try {
            const result = await read(batch, full);
            if (!active) break;
            if (full && result.mapping_revision) {
              for (const [id, prior] of mappings) if (prior === batch) mappings.delete(id);
              mappings.set(result.mapping_revision,batch);
            }
            apply(Object.fromEntries(batch.map(code=>[code,result.balances[code] ?? null])));
          } catch {
            // An older server (or a disconnected till) keeps the normal catalogue path.
            if (active) apply(Object.fromEntries(batch.map(code=>[code,null])));
          }
        }
      }
    } finally { running = false; }
  }
  const hint = (raw?: unknown) => {
    const msg = raw as {mapping_revision?:string;pool_ids?:unknown} | null;
    const batch = msg?.mapping_revision && mappings.get(msg.mapping_revision);
    if (!batch || !Array.isArray(msg?.pool_ids)) return;
    for (const id of msg.pool_ids) if (typeof id === "string" && /^\d+$/.test(id) && batch[Number(id)]) pending.add(batch[Number(id)]);
    if (pending.size) schedule();
  };
  const renew = () => { register=true; schedule(); };
  const committed = (event:Event) => {
    const detail=(event as CustomEvent<{profile:string;codes:string[]}>).detail;
    if(!scope || detail?.profile!==scope)return;
    for(const code of detail.codes)if(codes.includes(code))pending.add(code);
    if(pending.size)schedule();
  };
  window.addEventListener(RETAIL_STOCK_COMMITTED,committed);
  socket.on(event,hint); socket.on("connect",renew);
  const renewal = setInterval(renew, 4*60*1000);
  schedule();
  return () => {active=false; clearTimeout(timer); clearInterval(renewal); window.removeEventListener(RETAIL_STOCK_COMMITTED,committed); socket.off(event,hint); socket.off("connect",renew);};
}

export function useRetailStockRows<T extends {item_code:string; actual_qty?:number|null; is_stock_item?: number|boolean|null; is_product_bundle?:number|boolean|null}>(
  rows:T[], scope:string, bind:(fn:(socket:Socket)=>()=>void)=>()=>void, read:Read,
):T[] {
  const codes = JSON.stringify([...new Set(rows.filter(r=>r.is_stock_item || r.is_product_bundle).map(r=>r.item_code))].sort());
  const key = JSON.stringify([scope,codes]);
  const [overlay,setOverlay] = useState<{key:string; values:RetailReply["balances"]}|null>(null);
  useEffect(() => {
    if (!scope || codes==="[]") return;
    return bind(socket=>watchRetailWindow(socket,JSON.parse(codes),read,values=>{
      setOverlay(prev=>({key,values:{...(prev?.key===key ? prev.values : {}),...values}}));
    },scope));
  },[scope,codes,bind,read,key]);
  return useMemo(() => !scope || overlay?.key!==key ? rows :
    rows.map(row => typeof overlay.values[row.item_code] === "number" && row.actual_qty!==overlay.values[row.item_code]
      ? {...row,actual_qty:overlay.values[row.item_code]} : row), [scope,overlay,key,rows]);
}
