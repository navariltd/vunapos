// @vitest-environment jsdom
import {act} from "react";
import {createRoot} from "react-dom/client";
import {expect,it,vi} from "vitest";
import {CustomerCreateFields} from "../components/CustomerCreateSheet";
import {emptyCustomerForm} from "../customerCreate";

vi.mock("frappe-react-sdk",()=>({useFrappePostCall:()=>({call:vi.fn()})}));

it("reveals missing name and type, focuses the first control and permits correction",async()=>{
 vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT",true);
 const host=document.body.appendChild(document.createElement("div")),root=createRoot(host),save=vi.fn();
 let form={...emptyCustomerForm(),customer_name:"   ",customer_type:""};
 const render=()=>root.render(<CustomerCreateFields formId="customer" form={form}
   options={{customer_types:["Individual"],default_customer_type:"Individual",countries:[]}} matches={null}
   onChange={()=>{}} onUseCustomer={()=>{}} onSubmit={save}/>);
 const submit=()=>host.querySelector("form")!.dispatchEvent(new Event("submit",{bubbles:true,cancelable:true}));
 try {
  await act(render);
  expect(host.querySelector('[role="alert"]')).toBeNull();
  await act(submit);
  expect(save).not.toHaveBeenCalled();
  expect(host.textContent).toContain("Enter customer name.");
  expect(document.activeElement).toBe(host.querySelector("input"));
  form={...form,customer_name:"Ann"};
  await act(render);
  await act(submit);
  expect(host.textContent).not.toContain("Enter customer name.");
  expect(document.activeElement?.getAttribute("role")).toBe("radio");
  form={...form,customer_type:"Individual"};
  await act(render);
  await act(submit);
  expect(save).toHaveBeenCalledTimes(1);
  expect(host.querySelector('[aria-invalid="true"]')).toBeNull();
 } finally {await act(()=>root.unmount());host.remove();vi.unstubAllGlobals();}
});
