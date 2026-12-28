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
  const updatePricing = vi.fn(async () => {});
  const toggle = vi.fn(),
    add = vi.fn();
  const item = {
    row_name: "row",
    cart_line_id: "milk-line",
    item_code: "milk",
    item_name: "Milk",
    qty: 1,
    rate: 100,
    pricing_override: { type: "rate" as const, value: 100 },
    amount: 100,
    stock_uom: "Nos",
    uom: "Carton",
    uoms: [
      { uom: "Nos", conversion_factor: 1 },
      { uom: "Carton", conversion_factor: 12 },
    ],
  };
  try {
    const render = (units: typeof item.uoms, expanded = false) =>
      act(async () =>
        root.render(
          <CartItemRow
            item={{ ...item, uoms: units }}
            expanded={expanded}
            isOnline
            onUpdateUom={update}
            onDuplicateItem={add}
            onToggle={toggle}
            onRemove={vi.fn()}
            onLoadBatches={vi.fn()}
            onUpdateBatchAllocations={vi.fn()}
            onUpdateQty={vi.fn()}
            onUpdatePricing={updatePricing}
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
    await render([item.uoms[1]], true);
    expect(node.textContent).not.toContain("Add UOM");
    const duplicate = [...node.querySelectorAll("button")].find(button => button.textContent === "Duplicate line")!;
    expect(duplicate).toBeDefined();
    const reset = [...node.querySelectorAll("button")].find(button => button.textContent?.trim() === "Reset pricing")!;
    expect(reset.parentElement).toBe(duplicate.parentElement?.parentElement);
    await act(async () => reset.click());
    expect(updatePricing).toHaveBeenCalledExactlyOnceWith("milk-line", undefined);
    await act(async () => duplicate.click());
    expect(add).toHaveBeenCalledExactlyOnceWith("milk-line");
  } finally {
    await act(async () => root.unmount());
    node.remove();
  }
});
