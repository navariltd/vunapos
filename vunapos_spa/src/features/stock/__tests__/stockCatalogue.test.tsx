// @vitest-environment jsdom
import {act} from "react";
import {createRoot} from "react-dom/client";
import {beforeEach,afterEach,it,expect,vi} from "vitest";
import {useStockCatalogue} from "../useStockCatalogue";

const batch=Array.from({length:60},(_,i)=>({name:String(i)}));
beforeEach(()=>{vi.useFakeTimers();vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT",true);});
afterEach(()=>{vi.useRealTimers();vi.unstubAllGlobals();});
it("appends pages once, retains existing rows on failure, retries the same offset and stops at the end",async()=>{
  const load=vi.fn().mockResolvedValueOnce(batch).mockRejectedValueOnce(Error("Offline"))
    .mockResolvedValueOnce([{name:"59"},{name:"60"}]);
  let state!:ReturnType<typeof useStockCatalogue<{name:string}>>;
  function View(){state=useStockCatalogue("P",load);return null;}
  const host=document.createElement("div"),root=createRoot(host);
  try{
    await act(()=>root.render(<View/>));await act(()=>vi.advanceTimersByTimeAsync(220));
    expect(state.items).toHaveLength(60);
    await act(()=>{state.loadMore();state.loadMore();});
    expect(load).toHaveBeenCalledTimes(2);expect(state.error).toBe("Offline");expect(state.items).toHaveLength(60);
    await act(()=>state.loadMore());
    expect(load.mock.calls.map(c=>c[0])).toEqual([0,60,60]);
    expect(state.items).toHaveLength(61);expect(state.hasMore).toBe(false);
    await act(()=>state.loadMore());expect(load).toHaveBeenCalledTimes(3);
  }finally{await act(()=>root.unmount());}
});
it("ignores late pages when search or profile changes",async()=>{
  let resolve!:(v:{name:string}[])=>void;
  const old=vi.fn(()=>new Promise<{name:string}[]>(r=>{resolve=r;}));
  const fresh=vi.fn().mockResolvedValue([{name:"NEW"}]);
  let state!:ReturnType<typeof useStockCatalogue<{name:string}>>;
  function View({scope,load}:{scope:string;load:typeof old}){state=useStockCatalogue(scope,load);return null;}
  const root=createRoot(document.createElement("div"));
  try{
    await act(()=>root.render(<View scope="old" load={old}/>));await act(()=>vi.advanceTimersByTimeAsync(220));
    await act(()=>root.render(<View scope="new" load={fresh}/>));
    await act(()=>resolve(batch));expect(state.items).toEqual([]);
    await act(()=>vi.advanceTimersByTimeAsync(220));expect(state.items).toEqual([{name:"NEW"}]);
    expect(fresh.mock.calls[0][0]).toBe(0);
  }finally{await act(()=>root.unmount());}
});
