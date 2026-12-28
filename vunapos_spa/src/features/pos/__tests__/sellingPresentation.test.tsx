// @vitest-environment jsdom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ItemCard } from "../components/ItemCard";
import { ItemListRow } from "../components/ItemListRow";
import type { ItemDTO } from "../types";

let host: HTMLDivElement;
let root: Root;
const item: ItemDTO = { item_code: "F67", item_name: "Premium carton", rate: 1300,
  actual_qty: 12, stock_uom: "Pcs", is_stock_item: 1 };
beforeEach(() => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  host = document.createElement("div"); document.body.append(host); root = createRoot(host);
});
afterEach(async () => { await act(() => root.unmount()); host.remove(); });
describe("shared selling card interactions", () => {
  it.each([ItemCard, ItemListRow])("shows the authoritative variant price range", async (Card) => {
    const add = vi.fn();
    await act(() => root.render(<Card item={{ ...item, has_variants: true, rate: 0, variant_price_range: { min: 156, max: 300 } }} currency="KES" onAdd={add} />));
    expect(host.textContent).toContain("156.00");
    expect(host.textContent).toContain("300.00");
    expect(host.textContent).not.toContain("Choose options");
    expect(host.textContent).not.toContain("Tax at checkout");
    host.querySelector<HTMLButtonElement>('[aria-label="Add Premium carton"]')!.click();
    expect(add).toHaveBeenCalledWith(expect.objectContaining({ has_variants: true }));
  });
  it("still displays an actual zero price for a non-template item", async () => {
    await act(() => root.render(<ItemCard item={{ ...item, rate: 0 }} currency="KES" onAdd={vi.fn()} />));
    expect(host.textContent).toContain("0.00");
    expect(host.textContent).not.toContain("Choose options");
  });
  it("adds from the name and badge but isolates stock details and the add button", async () => {
    const add = vi.fn();
    await act(() => root.render(<ItemCard item={item} currency="KES" onAdd={add} />));
    host.querySelector("h3")!.click();
    expect(add).toHaveBeenCalledTimes(1);
    host.querySelector<HTMLButtonElement>('[aria-label="View stock balance details"]')!.click();
    expect(add).toHaveBeenCalledTimes(1);
    host.querySelector<HTMLButtonElement>('[aria-label="Add Premium carton"]')!.click();
    expect(add).toHaveBeenCalledTimes(2);
    const button = host.querySelector<HTMLButtonElement>('[aria-label="Add Premium carton"]')!;
    button.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true }));
    expect(add).toHaveBeenCalledTimes(2); // native button click, not the ancestor's key handler
    const target = host.querySelector<HTMLElement>('[role="button"]')!;
    target.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true }));
    expect(add).toHaveBeenCalledTimes(3);
    expect(host.textContent).toContain("1,300.00");
    expect(host.querySelector('span[title="KES 1,300.00"] span')?.className).toContain("whitespace-nowrap");
  });
  it.each([{ actual_qty: 0 }, { ordering_paused: true }, { pending: true }])("preserves disabled actions: %j", async ({ pending, ...changes }) => {
    const add = vi.fn();
    await act(() => root.render(<ItemCard item={{ ...item, ...changes }} pending={pending} onAdd={add} />));
    host.querySelector("h3")!.click();
    host.querySelector<HTMLButtonElement>('[aria-label="Add Premium carton"]')!.click();
    expect(add).not.toHaveBeenCalled();
  });
  it("keeps empty image areas blank and displays zero-tax metadata", async () => {
    const tax = { template: "Zero", net_rate: 1300, tax_amount: 0, accounts: [], tax_rate: 0, inclusive: false, inclusive_tax_rate: 0, exclusive_tax_rate: 0, gross_rate: 1300 };
    await act(() => root.render(<ItemCard item={{ ...item, item_tax: tax }} onAdd={() => {}} />));
    expect(host.querySelector("img")).toBeNull();
    expect(host.querySelector('[role="button"]')!.firstElementChild!.textContent).toBe("");
    expect(host.textContent).toContain("Excl. · 0%");
  });
});
