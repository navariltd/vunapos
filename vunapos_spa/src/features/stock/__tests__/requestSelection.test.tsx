// @vitest-environment jsdom
import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { RequestItemSelector } from "../RequestItemSelector";

const { lookup, scan } = vi.hoisted(()=>({lookup:vi.fn(),scan:vi.fn()}));
vi.mock("frappe-react-sdk",()=>({useFrappePostCall:(method:string)=>({call:method.endsWith("scan_request_item")?scan:lookup})}));
const item={item_code:"MILK",item_name:"Milk",stock_uom:"L",actual_qty:0,uoms:[{uom:"L",conversion_factor:1},{uom:"Box",conversion_factor:12}]};
beforeEach(()=>{
  vi.useFakeTimers();
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT",true);
  vi.stubGlobal("ResizeObserver",class{observe(){}disconnect(){}});
  HTMLElement.prototype.scrollIntoView=vi.fn();
  lookup.mockResolvedValue({message:{ok:true,data:[item]}});
  scan.mockResolvedValue({message:{ok:true,data:{item,uom:"Box"}}});
});
afterEach(()=>{vi.useRealTimers();vi.unstubAllGlobals();});

it("loads the next page from the scroll sentinel without losing selected items",async()=>{
  vi.stubGlobal("matchMedia",()=>({matches:true,addEventListener:vi.fn(),removeEventListener:vi.fn()}));
  let intersect!:(entries:{isIntersecting:boolean}[])=>void;
  vi.stubGlobal("IntersectionObserver",class{constructor(cb:typeof intersect){intersect=cb;}observe(){}disconnect(){}});
  const first=Array.from({length:60},(_,i)=>({...item,item_code:`ITEM-${i}`,item_name:`Item ${i}`}));
  lookup.mockResolvedValueOnce({message:{ok:true,data:first}}).mockResolvedValueOnce({message:{ok:true,data:[{...item,item_code:"LAST",item_name:"Last"}]}});
  const host=document.body.appendChild(document.createElement("div")),root=createRoot(host),confirmed=vi.fn();
  try{
    await act(()=>root.render(<RequestItemSelector profile="P" warehouse="Depot" initial={[]} atTop={false} onConfirm={confirmed} onCancel={()=>{}}/>));
    await act(()=>vi.advanceTimersByTimeAsync(250));
    await act(()=>host.querySelector<HTMLButtonElement>('[aria-label="Add Item 0"]')!.click());
    await act(()=>intersect([{isIntersecting:true}]));
    expect(lookup).toHaveBeenLastCalledWith({pos_profile:"P",query:"",start:60,page_length:60});
    expect(host.querySelector('[aria-label="Add Last"]')).not.toBeNull();
    expect(host.querySelector('[aria-label="Add Item 0"]')).not.toBeNull();
    await act(()=>[...host.querySelectorAll<HTMLButtonElement>("button")].find(b=>b.textContent==="Confirm items")!.click());
    expect(confirmed).toHaveBeenCalledWith([expect.objectContaining({item:first[0],qty:1})]);
  }finally{await act(()=>root.unmount());host.remove();}
});

it.each([true,false])("keeps requested quantities local until confirmation (persistent cart: %s)",async(wide)=>{
  vi.stubGlobal("matchMedia",(query:string)=>({matches:query === "(pointer: coarse)" ? !wide : wide,addEventListener:vi.fn(),removeEventListener:vi.fn()}));
  const host=document.body.appendChild(document.createElement("div")),root=createRoot(host);
  const confirmed=vi.fn(),cancelled=vi.fn();
  const initial=[{item,qty:2,uom:"L"}];
  const button=(label:string)=>[...host.querySelectorAll<HTMLButtonElement>("button")].find(b=>b.textContent===label)!;
  try{
    await act(()=>root.render(<RequestItemSelector profile="P" warehouse="Depot" initial={initial} atTop={false} onConfirm={confirmed} onCancel={cancelled}/>));
    await act(()=>vi.advanceTimersByTimeAsync(250));
    expect(lookup).toHaveBeenCalledWith({pos_profile:"P",query:"",start:0,page_length:60});
    const search=host.querySelector<HTMLInputElement>('#item-search')!;
    search.focus();
    await act(()=>host.querySelector<HTMLButtonElement>('[aria-label="Add Milk"]')!.click());
    expect(document.activeElement===search).toBe(wide);
    if(!wide)await act(()=>host.querySelector<HTMLButtonElement>('[aria-label="Open cart"]')!.click());
    expect(host.querySelector<HTMLInputElement>('[aria-label="Milk quantity"]')!.value).toBe("3");
    const footer=host.querySelector("footer")!;
    expect(footer.querySelectorAll("button")).toHaveLength(1);
    expect(footer.textContent).toBe("Confirm items");
    if(!wide){
      await act(()=>host.querySelector<HTMLButtonElement>('[aria-label="Close cart"]')!.click());
      expect(cancelled).not.toHaveBeenCalled();
      await act(()=>host.querySelector<HTMLButtonElement>('[aria-label="Open cart"]')!.click());
      expect(host.querySelector<HTMLInputElement>('[aria-label="Milk quantity"]')!.value).toBe("3");
    }
    expect(initial[0].qty).toBe(2);
    expect(confirmed).not.toHaveBeenCalled();
    // Escape in the quantity field must not cancel the entire selection.
    await act(()=>host.querySelector<HTMLInputElement>('[aria-label="Milk quantity"]')!.dispatchEvent(new KeyboardEvent("keydown",{key:"Escape",bubbles:true,cancelable:true})));
    expect(cancelled).not.toHaveBeenCalled();
    await act(()=>button("Confirm items").click());
    expect(confirmed).toHaveBeenCalledWith([{item,qty:3,uom:"L"}]);
    expect(host.textContent).not.toContain("Checkout");
    expect(host.textContent).not.toContain("Tax at checkout");
  }finally{await act(()=>root.unmount());host.remove();}
});
