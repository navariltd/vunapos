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
