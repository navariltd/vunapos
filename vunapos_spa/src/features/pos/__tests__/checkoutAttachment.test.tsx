// @vitest-environment jsdom
import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, expect, it, vi } from "vitest";
import { CheckoutAttachmentField } from "../components/CheckoutAttachmentField";
import { getPendingCheckoutUploads } from "../checkoutUploads";

Object.assign(globalThis,{IS_REACT_ACT_ENVIRONMENT:true});
let root:ReturnType<typeof createRoot>|undefined;
let host:HTMLDivElement;
afterEach(async()=>{await act(async()=>root?.unmount());host?.remove();vi.unstubAllGlobals();});

it("routes Choose file to the picker and Take photo to live camera access",async()=>{
  const change=vi.fn(),fetcher=vi.fn();vi.stubGlobal("fetch",fetcher);
  const camera=vi.fn().mockRejectedValue(new DOMException("Denied","NotAllowedError"));
  vi.stubGlobal("navigator",{mediaDevices:{getUserMedia:camera}});
  host=document.body.appendChild(document.createElement("div"));root=createRoot(host);
  await act(async()=>root!.render(<CheckoutAttachmentField profile="Till" value="" onChange={change}
    field={{doctype:"Sales Order",fieldname:"lpo",fieldtype:"Attach",label:"LPO attachment",required:false}}/>));
  const trigger=()=>Array.from(host.querySelectorAll("button")).find(button=>button.textContent?.trim()==="Attach file")!;
  expect(host.querySelector('[role="dialog"]')).toBeNull();
  await act(async()=>trigger().click());
  expect(host.querySelector('[role="dialog"]')).not.toBeNull();
  expect(fetcher).not.toHaveBeenCalled();
  const input=host.querySelector<HTMLInputElement>('[aria-label="LPO attachment"]')!;
  const choose=vi.spyOn(input,"click").mockImplementation(()=>{});
  await act(async()=>Array.from(host.querySelectorAll("button")).find(button=>button.textContent?.trim()==="Choose file")!.click());
  expect(choose).toHaveBeenCalledTimes(1);expect(camera).not.toHaveBeenCalled();
  expect(host.querySelector('[role="dialog"]')).toBeNull();
  await act(async()=>trigger().click());
  await act(async()=>Array.from(host.querySelectorAll("button")).find(button=>button.textContent?.trim()==="Take photo")!.click());
  expect(camera).toHaveBeenCalledTimes(1);
  expect(choose).toHaveBeenCalledTimes(1);
  expect(host.querySelector('[aria-label="Camera preview"]')).not.toBeNull();
  expect(host.querySelector('[role="alert"]')?.textContent).toContain("Camera permission was denied");
  await act(async()=>host.querySelector<HTMLButtonElement>('[aria-label="Close"]')!.click());
  await act(async()=>trigger().click());
  await act(async()=>host.querySelector<HTMLButtonElement>('[aria-label="Close"]')!.click());
  expect(host.querySelector('[role="dialog"]')).toBeNull();
  expect(change).not.toHaveBeenCalled();expect(fetcher).not.toHaveBeenCalled();
});

it("uploads only a staged private file and removes it locally without saving a transaction",async()=>{
  const change=vi.fn();
  const fetcher=vi.fn().mockResolvedValueOnce({ok:true,json:async()=>({message:{data:{csrf_token:"csrf"}}})})
    .mockResolvedValueOnce({ok:true,json:async()=>({message:{file_url:"/private/files/LPO.pdf"}})});
  vi.stubGlobal("fetch",fetcher);
  host=document.body.appendChild(document.createElement("div"));root=createRoot(host);
  const field={doctype:"Sales Order" as const,fieldname:"lpo",fieldtype:"Attach",label:"LPO attachment",required:false};
  await act(async()=>root!.render(<CheckoutAttachmentField field={field} profile="Till" value="" onChange={change}/>));
  const file=new File(["%PDF-1.4"],"LPO.pdf",{type:"application/pdf"});
  const input=host.querySelector<HTMLInputElement>('[aria-label="LPO attachment"]')!;
  Object.defineProperty(input,"files",{value:[file]});
  await act(async()=>input.dispatchEvent(new Event("change",{bubbles:true})));
  expect(change).toHaveBeenCalledWith("/private/files/LPO.pdf");
  expect(fetcher.mock.calls.map(row=>row[0])).toEqual([
    "/api/method/vunapos.api.auth.get_csrf_token","/api/method/vunapos.api.checkout_attachments.upload",
  ]);
  const body=fetcher.mock.calls[1][1].body as FormData;
  expect(body.get("docname")).toBeNull();
  expect(body.get("transaction_doctype")).toBe("Sales Order");
  expect(getPendingCheckoutUploads()).toBe(0);
  await act(async()=>root!.render(<CheckoutAttachmentField field={field} profile="Till" value="/private/files/LPO.pdf" onChange={change}/>));
  await act(async()=>host.querySelector<HTMLButtonElement>('[aria-label="Remove LPO attachment"]')!.click());
  expect(change).toHaveBeenLastCalledWith("");
  expect(fetcher).toHaveBeenCalledTimes(2);
});

it("keeps the previous attachment on a failed replacement and releases the checkout lock",async()=>{
  const change=vi.fn();
  vi.stubGlobal("fetch",vi.fn().mockRejectedValue(new Error("Offline")));
  host=document.body.appendChild(document.createElement("div"));root=createRoot(host);
  await act(async()=>root!.render(<CheckoutAttachmentField profile="Till" value="/private/files/previous.pdf" onChange={change}
    field={{doctype:"Sales Order",fieldname:"lpo",fieldtype:"Attach",label:"LPO attachment",required:false}}/>));
  const input=host.querySelector<HTMLInputElement>('[aria-label="LPO attachment"]')!;
  Object.defineProperty(input,"files",{value:[new File(["PDF"],"LPO.pdf")]});
  await act(async()=>input.dispatchEvent(new Event("change",{bubbles:true})));
  expect(change).not.toHaveBeenCalled();
  expect(host.textContent).toContain("previous.pdf");
  expect(host.querySelector('[role="alert"]')?.textContent).toContain("Offline");
  expect(getPendingCheckoutUploads()).toBe(0);
});
