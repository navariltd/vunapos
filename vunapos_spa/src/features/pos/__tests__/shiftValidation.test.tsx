// @vitest-environment jsdom
import {act} from "react";
import {createRoot} from "react-dom/client";
import {expect,it,vi} from "vitest";
import {OpeningShiftForm} from "../components/PosOpeningEntryDialog";

vi.mock("frappe-react-sdk",()=>({useFrappePostCall:()=>({call:vi.fn()})}));
it("marks invalid opening balances without submitting and accepts a corrected zero",async()=>{
 vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT",true);
 let frame: FrameRequestCallback | undefined;
 vi.stubGlobal("requestAnimationFrame",(callback:FrameRequestCallback)=>{frame=callback;return 1;});
 const host=document.body.appendChild(document.createElement("div")),root=createRoot(host),create=vi.fn();
 try {
  await act(()=>root.render(<OpeningShiftForm embedded createEntry={create} posProfile="Till" profiles={[]} modesOfPayment={[{mode_of_payment:"Cash"}]}/>));
  const input=host.querySelector<HTMLInputElement>('[aria-label="Cash opening balance"]')!;
  const type=async(value:string)=>act(()=>{
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,"value")!.set!.call(input,value);
    input.dispatchEvent(new Event("input",{bubbles:true}));
  });
  await type("-2");
  await act(()=>host.querySelector<HTMLButtonElement>("button")!.click());
  await act(()=>frame?.(0));
  expect(create).not.toHaveBeenCalled();
  expect(input.getAttribute("aria-invalid")).toBe("true");
  expect(document.activeElement).toBe(input);
  await type("0");
  expect(input.getAttribute("aria-invalid")).toBeNull();
  await act(()=>host.querySelector<HTMLButtonElement>("button")!.click());
  expect(create).toHaveBeenCalledWith({pos_profile:"Till",opening_balance:[{mode_of_payment:"Cash",opening_amount:0}]});
 } finally {await act(()=>root.unmount());host.remove();vi.unstubAllGlobals();}
});
