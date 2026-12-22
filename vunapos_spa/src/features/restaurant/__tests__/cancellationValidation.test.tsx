// @vitest-environment jsdom
import {act, type ReactNode} from "react";
import {createRoot} from "react-dom/client";
import {expect,it,vi} from "vitest";
import {CancelOrderItems} from "../components/CancelOrderItems";
const calls=vi.hoisted(()=>({cancel:vi.fn(),preview:vi.fn()}));
vi.mock("frappe-react-sdk",()=>({useFrappePostCall:()=>({call:vi.fn()})}));
vi.mock("../../../services/vunaApi",async(importOriginal)=>({
 ...await importOriginal<typeof import("../../../services/vunaApi")>(),
 cancelOrderItems:calls.cancel,previewItemCancellation:calls.preview,
}));
vi.mock("../../../components/ui/ConfirmDialog",()=>({
 ConfirmDialog:({isOpen,children,onConfirm,confirmDisabled}:{isOpen:boolean;children:ReactNode;onConfirm:()=>void;confirmDisabled:boolean})=>
   isOpen ? <div>{children}<button disabled={confirmDisabled} onClick={onConfirm}>Confirm</button></div> : null,
}));
it("identifies an invalid quantity and missing reason without cancelling",async()=>{
 vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT",true);
 calls.preview.mockResolvedValue({order:"SO-1",fingerprint:"v1",pos_profile:"Till",requires_manager_pin:false,
   lines:[{line_id:"row1",item_name:"Tea",qty:2,uom:"Cup",max_cancel_qty:2}]});
 const host=document.body.appendChild(document.createElement("div")),root=createRoot(host);
 const type=async(input:HTMLInputElement|HTMLTextAreaElement,value:string)=>act(()=>{
   Object.getOwnPropertyDescriptor(input instanceof HTMLInputElement ? HTMLInputElement.prototype : HTMLTextAreaElement.prototype,"value")!.set!.call(input,value);
   input.dispatchEvent(new Event("input",{bubbles:true}));
 });
 try {
  await act(()=>root.render(<CancelOrderItems order="SO-1" allowed onChanged={()=>{}}/>));
  await act(()=>host.querySelector("button")!.click());
  const qty=host.querySelector<HTMLInputElement>('input[aria-label="Tea quantity to cancel"]')!;
  await type(qty,"3");
  expect(qty.getAttribute("aria-invalid")).toBe("true");
  await type(qty,"1");
  const confirm=()=>[...host.querySelectorAll("button")].find(button=>button.textContent==="Confirm")!;
  await act(()=>confirm().click());
  expect(calls.cancel).not.toHaveBeenCalled();
  expect(host.textContent).toContain("Enter a reason for cancellation.");
  expect(document.activeElement).toBe(host.querySelector("textarea"));
  await type(host.querySelector("textarea")!,"Wrong dish");
  expect(host.textContent).not.toContain("Enter a reason for cancellation.");
 } finally {await act(()=>root.unmount());host.remove();vi.unstubAllGlobals();}
});
