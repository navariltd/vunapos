// @vitest-environment jsdom
import { act } from "react";
import { createRoot } from "react-dom/client";
import { expect, it, vi } from "vitest";
import { CartItemRow } from "../components/CartItemRow";

it("switches a collapsed cart line from its scanned unit without opening details or adding a line", async () => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  const node = document.body.appendChild(document.createElement("div"));
  const root = createRoot(node);
  const update = vi.fn(async () => {});
  const toggle = vi.fn(),
    add = vi.fn();
  const item = {
    row_name: "row",
    cart_line_id: "milk-line",
    item_code: "milk",
    item_name: "Milk",
    qty: 1,
    rate: 100,
    amount: 100,
    stock_uom: "Nos",
    uom: "Carton",
    uoms: [
      { uom: "Nos", conversion_factor: 1 },
      { uom: "Carton", conversion_factor: 12 },
    ],
  };
  try {
    const render = (units: typeof item.uoms) =>
      act(async () =>
        root.render(
          <CartItemRow
            item={{ ...item, uoms: units }}
            expanded={false}
            isOnline
            onUpdateUom={update}
            onAddItemUom={add}
            onToggle={toggle}
            onRemove={vi.fn()}
            onLoadBatches={vi.fn()}
            onUpdateBatchAllocations={vi.fn()}
            onUpdateQty={vi.fn()}
            onUpdatePricing={vi.fn()}
            onUpdateNote={vi.fn()}
            onUpdateSerialAllocations={vi.fn()}
          />
        )
      );
    await render(item.uoms);
    const select = node.querySelector<HTMLSelectElement>('select[aria-label="Selling unit for Milk"]')!;
    expect(select.value).toBe("Carton");
    expect(select.options.length).toBe(2);
    await act(async () => {
      select.value = "Nos";
      select.dispatchEvent(new Event("change", { bubbles: true }));
    });
    expect(update).toHaveBeenCalledExactlyOnceWith("milk-line", "Nos", 1);
    expect(toggle).not.toHaveBeenCalled();
    expect(add).not.toHaveBeenCalled();
    await render([item.uoms[1]]);
    expect(node.querySelector("select")).toBeNull();
    expect(node.textContent).toContain("Selling unit: Carton");
  } finally {
    await act(async () => root.unmount());
    node.remove();
  }
});
