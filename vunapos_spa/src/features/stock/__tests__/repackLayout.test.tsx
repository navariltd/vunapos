// @vitest-environment jsdom
import { act } from "react";
import { createRoot } from "react-dom/client";
import { expect, it, vi } from "vitest";
import { StockEntryForm } from "../StockEntryForm";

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
const { update, suggest } = vi.hoisted(() => ({ update: vi.fn(), suggest: vi.fn() }));
vi.mock("frappe-react-sdk", () => ({
  useFrappePostCall: (method: string) => ({ call: method.endsWith("get_auto_data") ? suggest : method.endsWith("update_stock_entry") ? update : vi.fn() }),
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

it("waits for an explicit type selection and shows Desk-style item suggestions", async () => {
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
    expect(host.querySelectorAll("table")).toHaveLength(2);
    expect(host.textContent).toContain("Items consumed");
    expect(host.textContent).toContain("Items produced");
    expect(host.textContent).toContain("Remarks");
    expect(host.textContent).not.toContain("Additional details");
    expect(host.textContent).not.toContain("Breakdown reason");
    await act(() =>
      host.querySelector<HTMLInputElement>('input[role="combobox"]')!.focus(),
    );
    const option = host.querySelector('[role="option"]')!;
    expect(option.children[0].textContent).toBe("F61");
    expect(option.children[1].textContent).toBe("Dairy Joy 200ml · Fresh Milk");
    await act(() => (option as HTMLButtonElement).click());
    expect(host.textContent).toContain("Batch B1");
    expect(document.querySelector("dialog")).toBeNull();
    const unit = host.querySelector<HTMLSelectElement>('select[aria-label="UOM for F61"]')!;
    await act(() => {
      unit.value = "Box";
      unit.dispatchEvent(new Event("change", { bubbles: true }));
    });
    expect(unit.closest("tr")!.textContent).toContain("600.00");
  } finally {
    await act(() => root.unmount());
    host.remove();
    vi.unstubAllGlobals();
  }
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
    expect(host.querySelector<HTMLInputElement>('[aria-label="Quantity for F61"]')?.value).toBe("2");
    const save = host.querySelector<HTMLButtonElement>('button[type="submit"]')!;
    expect(save.textContent).toBe("Save changes");
    await act(() => save.click());
    expect(host.textContent).toContain("48 Pcs required");
    expect(update).not.toHaveBeenCalled();
    const open = () => host.querySelector<HTMLButtonElement>('button[aria-haspopup="dialog"]')!.click();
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
    await act(() => save.click());
    expect(update).toHaveBeenCalledWith(expect.objectContaining({name:"STE-1", modified:"v1", values:{remarks:"Rebag"}}));
    expect(update.mock.calls[0][0].inputs[0].tracking).toEqual([{batch_no:"B1",qty:40},{batch_no:"B2",qty:8}]);
    expect(saved).toHaveBeenCalledOnce();
  } finally {
    await act(() => root.unmount());
    host.remove();
    vi.unstubAllGlobals();
  }
});
