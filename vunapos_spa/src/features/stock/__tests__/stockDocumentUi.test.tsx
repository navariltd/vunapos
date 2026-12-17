// @vitest-environment jsdom
import { act } from "react";
import { createRoot } from "react-dom/client";
import { expect, it, vi } from "vitest";
import { StockActionMenu } from "../StockDocumentUi";
import { stockItemHeading, sharedWarehouse } from "../stockDetailsPresentation";

it("shows only server transitions, dismisses with Escape and selects a transition", async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  const host = document.body.appendChild(document.createElement("div"));
  const root = createRoot(host), choose = vi.fn();
  try {
    await act(() => root.render(<StockActionMenu actions={[{action:"Custom review",next_state:"Checked"}]} onChoose={choose}/>));
    const button = host.querySelector("button")!;
    expect(host.querySelector('[role="menu"]')).toBeNull();
    await act(() => button.click());
    expect(host.querySelector('[role="menuitem"]')?.textContent).toContain("Custom review");
    await act(() => document.dispatchEvent(new KeyboardEvent("keydown", {key:"Escape"})));
    expect(host.querySelector('[role="menu"]')).toBeNull();
    await act(() => button.click());
    await act(() => host.querySelector<HTMLButtonElement>('[role="menuitem"]')!.click());
    expect(choose).toHaveBeenCalledWith({action:"Custom review",next_state:"Checked"});
    await act(() => root.render(<StockActionMenu actions={[]} onChoose={choose}/>));
    expect(host.textContent).toBe("");
  } finally { await act(() => root.unmount()); host.remove(); }
});
it("groups actual purpose and roles rather than custom entry type names", () => {
  expect(stockItemHeading("Repack", {is_finished_item:1})).toBe("Produced items");
  expect(stockItemHeading("Manufacture", {is_scrap_item:1,is_finished_item:1})).toBe("Scrap / by-products");
  expect(stockItemHeading("Manufacture", {})).toBe("Consumed materials");
  expect(stockItemHeading("Material Transfer", {})).toBe("Transferred items");
  expect(stockItemHeading(undefined, {})).toBe("Items");
  expect(sharedWarehouse([{s_warehouse:"A"},{s_warehouse:"A"},{t_warehouse:"B"}],"s_warehouse")).toBe("A");
  expect(sharedWarehouse([{s_warehouse:"A"},{s_warehouse:"B"}],"s_warehouse")).toBeUndefined();
});
