// @vitest-environment jsdom
import {act, type ReactNode} from "react";
import {createRoot} from "react-dom/client";
import {expect,it,vi} from "vitest";
import {ReceiveStockDialog} from "../ReceiveStockDialog";
import type {StockEntryDetails} from "../types";
import {useUiFeedbackStore} from "../../pos/stores/uiFeedbackStore";

vi.mock("../StockItemWorkspace",()=>({
  StockItemWorkspace:({children,onConfirm,onCancel}:{children:ReactNode;onConfirm:()=>void;onCancel:()=>void})=><div>{children}<button onClick={onConfirm}>Confirm items</button><button onClick={onCancel}>Cancel selection</button></div>,
  StockSelectedItems:({rows}:{rows:{name:string}[]})=><div>{rows.map((row,i)=><p key={i}>{row.name}</p>)}</div>,
}));

it("reveals and focuses the receipt allocation error, then permits a corrected local confirmation",async()=>{
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT",true);
  vi.stubGlobal("requestAnimationFrame",(callback:FrameRequestCallback)=>{callback(0);return 1;});
  const scroll=vi.fn();
  const original=HTMLElement.prototype.scrollIntoView;
  HTMLElement.prototype.scrollIntoView=scroll;
  const host=document.body.appendChild(document.createElement("div")),root=createRoot(host),save=vi.fn();
  const transfer={name:"OUT",warehouse:"Depot",items:[{name:"row",item_code:"MILK",item_name:"Milk",qty:10,uom:"Pc",stock_uom:"Pc",remaining_qty:10,tracking:[{batch_no:"A",qty:5},{batch_no:"B",qty:5}]}]} as StockEntryDetails;
  try{
    await act(()=>root.render(<ReceiveStockDialog transfer={transfer} busy={false} online error="" onClose={()=>{}} onReceive={save}/>));
    await act(()=>host.querySelector<HTMLButtonElement>('[aria-label="Decrease Milk"]')!.click());
    const confirm=()=>Array.from(host.querySelectorAll("button")).find(button=>button.textContent==="Confirm items")!;
    await act(()=>confirm().click());
    const quantity=host.querySelector<HTMLInputElement>('[aria-label="Milk quantity"]')!;
    expect(quantity.getAttribute("aria-invalid")).toBe("true");
    expect(document.activeElement).toBe(quantity);
    expect(scroll).toHaveBeenCalled();
    expect(save).not.toHaveBeenCalled();
    const batch=host.querySelector<HTMLInputElement>('[aria-label="Accepted quantity from batch B"]')!;
    await act(()=>{
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,"value")!.set!.call(batch,"4");
      batch.dispatchEvent(new Event("input",{bubbles:true}));
    });
    expect(quantity.hasAttribute("aria-invalid")).toBe(false);
    await act(()=>confirm().click());
    expect(host.textContent).toContain("Receipt draft");
    expect(save).not.toHaveBeenCalled();
  }finally{await act(()=>root.unmount());host.remove();HTMLElement.prototype.scrollIntoView=original;vi.unstubAllGlobals();}
});

it("preselects transfer quantities, confirms locally and saves only from review",async()=>{
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT",true);
  const host=document.body.appendChild(document.createElement("div")),root=createRoot(host),save=vi.fn(),close=vi.fn();
  const transfer={name:"OUT",warehouse:"Depot",items:[{name:"source-row",item_code:"MILK",item_name:"Milk",qty:2,uom:"Carton",conversion_factor:12,stock_uom:"Pcs",remaining_qty:24}]} as StockEntryDetails;
  const click=async(label:string)=>{const button=Array.from(host.querySelectorAll("button")).find(b=>b.textContent===label)!;await act(()=>button.click());};
  try {
    await act(()=>root.render(<ReceiveStockDialog transfer={transfer} busy={false} online error="" onClose={close} onReceive={save}/>));
    expect((host.querySelector('input[aria-label="Milk quantity"]') as HTMLInputElement).value).toBe("2");
    await act(()=> (host.querySelector('button[aria-label="Increase Milk"]') as HTMLButtonElement).click());
    expect((host.querySelector('input[aria-label="Milk quantity"]') as HTMLInputElement).value).toBe("2");
    expect(save).not.toHaveBeenCalled();
    expect(host.querySelector('[role="alert"]')).toBeNull();
    expect(useUiFeedbackStore.getState().toast).toEqual({type:"error",message:"Only 24 Pcs remain in this transfer."});
    await act(()=> (host.querySelector('button[aria-label="Decrease Milk"]') as HTMLButtonElement).click());
    expect((host.querySelector('input[aria-label="Milk quantity"]') as HTMLInputElement).value).toBe("1");
    await act(()=> (host.querySelector('button[aria-label="Increase Milk"]') as HTMLButtonElement).click());
    expect((host.querySelector('input[aria-label="Milk quantity"]') as HTMLInputElement).value).toBe("2");
    await click("Confirm items");
    expect(host.textContent).toContain("Receipt draft");expect(save).not.toHaveBeenCalled();
    expect(host.textContent).not.toContain("Stock has not been received");
    expect(host.textContent).not.toContain("Unsaved");
    await click("Edit items");
    await act(()=> (host.querySelector('button[aria-label="Remove Milk"]') as HTMLButtonElement).click());
    await click("Cancel selection");
    expect(host.textContent).toContain("Milk");expect(close).not.toHaveBeenCalled();
    await click("Save");
    expect(save).toHaveBeenCalledWith([{source_row:"source-row",qty:2,uom:"Carton",allocations:undefined}],expect.any(String));
  }finally {await act(()=>root.unmount());host.remove();vi.unstubAllGlobals();}
});
