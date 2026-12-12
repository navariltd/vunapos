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
vi.mock("frappe-react-sdk", () => ({
  useFrappePostCall: () => ({ call: vi.fn() }),
  useFrappeGetCall: (method: string) =>
    method.endsWith("stock_entry_form")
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
                  item_name: "Dairy Joy 200ml",
                  item_group: "Fresh Milk",
                  stock_uom: "Pcs",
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
    await act(() =>
      host.querySelector<HTMLInputElement>('input[role="combobox"]')!.focus(),
    );
    const option = host.querySelector('[role="option"]')!;
    expect(option.children[0].textContent).toBe("F61");
    expect(option.children[1].textContent).toBe("Dairy Joy 200ml · Fresh Milk");
  } finally {
    await act(() => root.unmount());
    host.remove();
    vi.unstubAllGlobals();
  }
});
