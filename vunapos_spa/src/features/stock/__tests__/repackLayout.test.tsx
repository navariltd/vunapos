// @vitest-environment jsdom
import { act } from "react";
import { createRoot } from "react-dom/client";
import { beforeEach, expect, it, vi } from "vitest";
import { StockEntryForm } from "../StockEntryForm";

beforeEach(() => {
  vi.stubGlobal("matchMedia",()=>({matches:true,addEventListener:vi.fn(),removeEventListener:vi.fn()}));
  vi.stubGlobal("ResizeObserver",class {observe(){} unobserve(){} disconnect(){}});
  HTMLElement.prototype.scrollIntoView=vi.fn();
  update.mockClear();
  lookup.mockResolvedValue({message:{ok:true,data:[{name:"F61",has_batch_no:1,item_name:"Dairy Joy 200ml",item_group:"Fresh Milk",stock_uom:"Pcs",uoms:[{uom:"Pcs",conversion_factor:1},{uom:"Box",conversion_factor:24}],rate:25}]}});
});
const hostButton=(host:HTMLElement,text:string)=>[...host.querySelectorAll<HTMLButtonElement>("button")].find(b=>b.textContent===text)!;
const field = (name: string, label: string, required = false) => ({
  name,
  label,
  required,
  type: "Data",
  options: "",
  section: "",
  section_id: "main",
  tab_id: "details",
  tab: "Entry details",
  in_list_view: true,
  column: 0,
});
const { update, suggest, lookup } = vi.hoisted(() => ({ update: vi.fn(), suggest: vi.fn(), lookup:vi.fn() }));
vi.mock("frappe-react-sdk", () => ({
  useFrappePostCall: (method: string) => ({ call: method.endsWith("get_auto_data") ? suggest : method.endsWith("update_stock_entry") ? update : lookup }),
  useFrappeGetCall: (method: string) =>
    method.endsWith("get_auto_data") ? {data:{message:[{batch_no:"B1",qty:40},{batch_no:"B2",qty:80}]}} : method.endsWith("search_link") ? {data:{message:[]}} : method.endsWith("stock_entry_form")
      ? {
          data: {
            message: {
              ok: true,
              data: {
                types: ["Repack"],
                choices: [
                  { name: "Repack", purpose: "Repack", layout: "conversion" },
                  { name: "Material Transfer", purpose: "Material Transfer", layout: "transfer" },
                ],
                currency: "KES",
                warehouses: ["Depot"],
                warehouse: "Depot",
                header: [
                  field("remarks", "Remarks"),
                  {
                    ...field("items", "Materials"),
                    type: "Table",
                    options: "Stock Entry Detail",
                  },
                  {
                    ...field("custom_reason", "Breakdown reason"),
                    tab_id: "other",
                    tab: "Other information",
                  },
                ],
                row: [
                  field("item_code", "Item code", true),
                  field("qty", "Qty", true),
                ],
              },
            },
          },
        }
      : {
          data: {
            message: {
              ok: true,
              data: [
                {
                  name: "F61",
                  has_batch_no: 1,
                  item_name: "Dairy Joy 200ml",
                  item_group: "Fresh Milk",
                  stock_uom: "Pcs",
                  uoms: [{uom:"Pcs", conversion_factor:1}, {uom:"Box", conversion_factor:24}],
                  rate: 25,
                },
              ],
            },
          },
        },
}));

it("opens the shared catalogue only after type selection and confirms without saving", async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  const host = document.body.appendChild(document.createElement("div"));
  const root = createRoot(host);
  try {
    await act(() =>
      root.render(<StockEntryForm profile="P" close={() => {}} />),
    );
    const picker = host.querySelector<HTMLButtonElement>(
      'button[aria-haspopup="listbox"]',
    )!;
    expect(picker.textContent).toContain("Select stock entry type");
    expect(host.querySelector("table")).toBeNull();
    expect(host.textContent).not.toContain("Save draft");
    await act(() => picker.click());
    await act(() =>
      host.querySelector<HTMLButtonElement>('[role="option"]')!.click(),
    );
    expect(host.textContent).toContain("Consumed items");
    expect(host.textContent).toContain("Produced items");
    expect(host.textContent).toContain("Remarks");
    await act(()=>hostButton(host,"Add items").click());
    await act(()=>new Promise(resolve=>setTimeout(resolve,250)));
    expect(host.textContent).not.toContain("Save draft");
    const add=host.querySelector<HTMLButtonElement>('[aria-label="Add Dairy Joy 200ml"]')!;
    await act(()=>add.click());
    expect(host.querySelector('[aria-label="Dairy Joy 200ml quantity"]')).not.toBeNull();
    await act(()=>hostButton(host,"Confirm items").click());
    expect(host.querySelectorAll("table")).toHaveLength(1);
    expect(host.textContent).toContain("Dairy Joy 200ml");
    expect(update).not.toHaveBeenCalled();
    await act(()=>hostButton(host,"Add items").click());
    expect(host.querySelector<HTMLInputElement>('[aria-label="Dairy Joy 200ml quantity"]')?.value).toBe("1");
    await act(()=>host.querySelector<HTMLButtonElement>('[aria-label="Remove Dairy Joy 200ml"]')!.click());
    await act(()=>host.querySelector<HTMLButtonElement>('[aria-label="Cancel item selection"]')!.click());
    expect(host.textContent).toContain("Dairy Joy 200ml");
  } finally {
    await act(() => root.unmount());
    host.remove();
    vi.unstubAllGlobals();
  }
});

it("uses the existing form to save mapped return row identities", async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT",true);
  const host=document.body.appendChild(document.createElement("div"));
  const root=createRoot(host);
  try {
    update.mockResolvedValue({message:{ok:true,data:{name:"STE"}}});
    await act(()=>root.render(<StockEntryForm profile="P" close={vi.fn()} onSaved={vi.fn()}
      draft={{mapped_return:true,name:"STE",modified:"rev",type:"Material Transfer",source:"Depot",target:"Returns",
        inputs:[{row_id:"ROW",name:"Milk",item_name:"Milk",stock_uom:"Nos",uom:"Nos",qty:"5",warehouse:"Depot",rate:0,extra:{}}],
        outputs:[],values:{remarks:"Return"}}}/>));
    expect(host.textContent).not.toContain("Add items");
    const input=host.querySelector<HTMLInputElement>('[aria-label="Quantity for Milk"]')!;
    await act(()=>{
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,"value")!.set!.call(input,"3");
      input.dispatchEvent(new Event("input",{bubbles:true}));
    });
    await act(()=>host.querySelector<HTMLButtonElement>('button[type="submit"]')!.click());
    expect(update).toHaveBeenCalledWith(expect.objectContaining({name:"STE",modified:"rev",
      inputs:[{row_id:"ROW",item_code:"Milk",qty:3,uom:"Nos"}]}));
  } finally {await act(()=>root.unmount());host.remove();vi.unstubAllGlobals();}
});

it("prefills a draft and saves against the reviewed name and version", async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  const host = document.body.appendChild(document.createElement("div"));
  const root = createRoot(host);
  const saved = vi.fn();
  const line = {name:"F61", item_name:"Milk", uom:"Box", uoms:[{uom:"Box", conversion_factor:24}], stock_uom:"Pcs", qty:"2", warehouse:"Depot", rate:25, extra:{}};
  try {
    update.mockResolvedValue({message:{ok:true, data:{name:"STE-1"}}});
    await act(() => root.render(<StockEntryForm profile="P" close={vi.fn()} onSaved={saved}
      draft={{name:"STE-1", modified:"v1", type:"Repack", source:"Depot", target:"Depot",
        inputs:[{...line,has_batch_no:1}], outputs:[{...line, name:"PACK"}], values:{remarks:"Rebag"}}} />));
    expect(host.textContent).toContain("Milk");
    const save = host.querySelector<HTMLButtonElement>('button[type="submit"]')!;
    expect(save.textContent).toBe("Save");
    await act(() => save.click());
    expect(host.textContent).toContain("48 Pcs required");
    expect(update).not.toHaveBeenCalled();
    await act(()=>hostButton(host,"Add items").click());
    expect(host.querySelector<HTMLInputElement>('[aria-label="Milk quantity"]')?.value).toBe("2");
    const open = () => [...host.querySelectorAll<HTMLButtonElement>('button[aria-haspopup="dialog"]')].find(button=>button.textContent?.includes("batch"))!.click();
    await act(open);
    const fill = async (index:number, value:string) => act(()=>{
      const input=document.querySelector<HTMLInputElement>(`[aria-label="Quantity ${index}"]`)!;
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,"value")!.set!.call(input,value);
      input.dispatchEvent(new Event("input",{bubbles:true}));
    });
    const button = (text:string)=>[...document.querySelectorAll<HTMLButtonElement>("dialog button")].find(b=>b.textContent===text)!;
    const add = async (index:number, batch:string) => {
      await act(()=>button("Add row").click());
      const pickers = document.querySelectorAll<HTMLButtonElement>('dialog button[aria-haspopup="listbox"]');
      await act(()=>pickers[index-1].click());
      const search = document.querySelector<HTMLInputElement>('dialog [role="combobox"]')!;
      if(index===2) expect(document.querySelector('dialog [role="listbox"]')?.textContent).not.toContain("B1");
      await act(()=>{
        Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,"value")!.set!.call(search,batch.toLowerCase());
        search.dispatchEvent(new Event("input",{bubbles:true}));
      });
      const options = document.querySelectorAll<HTMLButtonElement>('dialog [role="option"]');
      expect(options).toHaveLength(1);
      expect(options[0].textContent).toContain(index===1 ? "40 Pcs available" : "80 Pcs available");
      await act(()=>search.dispatchEvent(new KeyboardEvent("keydown",{key:"Enter",bubbles:true})));
    };
    await add(1,"B1");
    await fill(1,"40");
    expect(button("Apply").disabled).toBe(true);
    await add(2,"B2");
    expect(document.querySelector<HTMLInputElement>('[aria-label="Quantity 2"]')!.value).toBe("8");
    await act(()=>button("Apply").click());
    expect(host.textContent).toContain("2 batches · 48 Pcs");
    await act(open);
    await fill(2,"5");
    await act(()=>button("Cancel").click());
    await act(()=>hostButton(host,"Confirm items").click());
    await act(() => host.querySelector<HTMLButtonElement>('button[type="submit"]')!.click());
    expect(update).toHaveBeenCalledWith(expect.objectContaining({name:"STE-1", modified:"v1", values:{remarks:"Rebag"}}));
    expect(update.mock.calls[0][0].inputs[0].tracking).toEqual([{batch_no:"B1",qty:40},{batch_no:"B2",qty:8}]);
    expect(saved).toHaveBeenCalledOnce();
  } finally {
    await act(() => root.unmount());
    host.remove();
    vi.unstubAllGlobals();
  }
});
