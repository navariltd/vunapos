// @vitest-environment jsdom
import { expect, it, vi } from "vitest";
import {watchRetailWindow,type RetailReply} from "../useRetailStockRows";
import {notifyRetailStockCommitted} from "../../retailStockEvents";
it("refreshes only affected visible rows after a local commit without a socket event",async()=>{
  vi.useFakeTimers();
  const socket={on:vi.fn(),off:vi.fn()}, apply=vi.fn();
  const read=vi.fn().mockResolvedValueOnce({mapping_revision:"watch",balances:{A:10,B:5}})
    .mockResolvedValue({mapping_revision:null,balances:{A:8}});
  const stop=watchRetailWindow(socket,["A","B"],read,apply,"Profile");
  try {
    await vi.advanceTimersByTimeAsync(101);
    notifyRetailStockCommitted("Other",["A"]);
    notifyRetailStockCommitted("Profile",["A","NOT-VISIBLE"]);
    await vi.advanceTimersByTimeAsync(101);
    expect(read.mock.calls).toEqual([[["A","B"],true],[["A"],false]]);
    expect(apply).toHaveBeenLastCalledWith({A:8});
    stop();notifyRetailStockCommitted("Profile",["A"]);
    await vi.advanceTimersByTimeAsync(101);
    expect(read).toHaveBeenCalledTimes(2);
  }finally{stop();vi.useRealTimers();}
});
it("reads both changed rows, ignores other windows, and does not apply a reply after unmount", async () => {
  vi.useFakeTimers();
  const listeners = new Map<string,(value?:unknown)=>void>();
  const socket = { on:(e:string,fn:(v?:unknown)=>void)=>listeners.set(e,fn), off:(e:string)=>listeners.delete(e) };
  let resolve!: (r:RetailReply)=>void;
  const calls:Array<[string[],boolean]>=[];
  const apply=vi.fn();
  const stop=watchRetailWindow(socket,["A","B","C"],(ids,reg)=>{
    calls.push([ids,reg]);return new Promise(r=>{resolve=r;});
  },apply);
  try {
    await vi.advanceTimersByTimeAsync(101);
    resolve({mapping_revision:"watch",balances:{A:1,B:2,C:3}});
    await vi.advanceTimersByTimeAsync(0);
    const hint=listeners.get("vunapos_retail_stock_changed")!;
    hint({mapping_revision:"other",pool_ids:["2"]}); hint({mapping_revision:"watch",pool_ids:["1","0","1"]});
    await vi.advanceTimersByTimeAsync(101);
    expect(calls).toEqual([[["A","B","C"],true],[["B","A"],false]]);
    listeners.get("connect")!();
    resolve({mapping_revision:null,balances:{A:0,B:1}});
    await vi.advanceTimersByTimeAsync(0);
    expect(calls[2]).toEqual([["A","B","C"],true]);
    expect(apply).toHaveBeenLastCalledWith({A:0,B:1});
    stop(); resolve({mapping_revision:"new",balances:{}});
    await vi.advanceTimersByTimeAsync(0);
    expect(apply).toHaveBeenCalledTimes(2);
  } finally {stop();vi.useRealTimers();}
});
