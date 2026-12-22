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
    expect(host.querySelector('[role="menu"]')?.className).toContain("bg-surface-container-high");
    await act(() => host.querySelector<HTMLButtonElement>('[aria-label="Close actions menu"]')!.click());
    expect(host.querySelector('[role="menu"]')).toBeNull();
    expect(choose).not.toHaveBeenCalled();
    await act(() => button.click());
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

it("bounds a long workflow menu to available viewport space", async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  const bounds = vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockReturnValue({ top: 540, bottom: 584, left: 200, right: 360, width: 160, height: 44, x: 200, y: 540, toJSON() {} });
  const host = document.body.appendChild(document.createElement("div"));
  const root = createRoot(host);
  try {
    await act(() => root.render(<StockActionMenu actions={Array.from({ length: 20 }, (_, i) => ({ action: `Action ${i}`, next_state: `State ${i}` }))} onChoose={() => {}} />));
    await act(() => host.querySelector<HTMLButtonElement>("button")!.click());
    const menu = host.querySelector<HTMLElement>('[role="menu"]')!;
    expect(menu.className).toContain("overflow-y-auto");
    expect(menu.className).toContain("fixed");
    expect(parseFloat(menu.style.maxHeight)).toBeLessThan(window.innerHeight);
    expect(parseFloat(menu.style.maxHeight)).toBeGreaterThan(0);
    expect(menu.querySelectorAll('[role="menuitem"]')).toHaveLength(20);
  } finally { await act(() => root.unmount()); host.remove(); bounds.mockRestore(); }
});
