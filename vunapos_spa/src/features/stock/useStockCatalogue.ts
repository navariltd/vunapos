import { useCallback, useEffect, useMemo, useRef, useState } from "react";

export const STOCK_PAGE_SIZE = 60;
type ItemKey = {name?:string;item_code?:string};
type Page<T> = {scope:object;items:T[];loading:boolean;hasMore:boolean;error:string};

/** Catalogue pages only; selected transaction rows belong to the parent editor. */
export function useStockCatalogue<T extends ItemKey>(context:string, load:(start:number, size:number, signal:AbortSignal)=>Promise<T[]>) {
  const scope=useMemo(()=>({context,load}),[context,load]);
  const [page,setPage]=useState<Page<T>>();
  const more=useRef<{scope:object|null;run:()=>void}>({scope:null,run:()=>{}});
  useEffect(()=>{
    const ac=new AbortController();
    let items:T[]=[], offset=0, loading=false, hasMore=true;
    async function run(){
      if(ac.signal.aborted||loading||!hasMore)return;
      loading=true;
      setPage({scope,items,loading:true,hasMore,error:""});
      try {
        const batch=await load(offset,STOCK_PAGE_SIZE,ac.signal);
        if(ac.signal.aborted)return;
        offset+=batch.length;
        hasMore=batch.length===STOCK_PAGE_SIZE;
        const known=new Set(items.map(item=>item.item_code||item.name));
        items=[...items,...batch.filter(item=>{const key=item.item_code||item.name;if(known.has(key))return false;known.add(key);return true;})];
        setPage({scope,items,loading:false,hasMore,error:""});
      }catch(e){if(!ac.signal.aborted)setPage({scope,items,loading:false,hasMore,error:e instanceof Error?e.message:"Could not load items."});}
      finally{loading=false;}
    }
    // Do not let a near-end event bypass the initial search debounce.
    const timer=setTimeout(()=>{more.current={scope,run};void run();},220);
    return ()=>{clearTimeout(timer);ac.abort();};
  },[scope,load]);
  const loadMore=useCallback(()=>{if(more.current.scope===scope)more.current.run();},[scope]);
  const current=page?.scope===scope?page:undefined;
  return {items:current?.items??[],loading:current?.loading??true,hasMore:current?.hasMore??true,error:current?.error??"",loadMore};
}
