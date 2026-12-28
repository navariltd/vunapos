// @vitest-environment jsdom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { ShippingAddressSelector } from "../components/ShippingAddressSelector";

const addresses = [
  { name: "ADDR-1", customer: "C-1", address_title: "Depot", city: "Ruiru", address_line1: "Market Road" },
  { name: "ADDR-2", customer: "C-1", address_title: "Shop", city: "Meru", address_line1: "Station Road" },
];
let container: HTMLDivElement;
let root: Root;
const select = vi.fn();
beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  select.mockClear();
  container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
});
afterEach(() => {
  act(() => root.unmount());
  container.remove();
  vi.unstubAllGlobals();
});
function render(value = "ADDR-1", loading = false, rows = addresses) {
  act(() => root.render(<ShippingAddressSelector addresses={rows} value={value} loading={loading} onSelect={select} />));
}
function input() { return container.querySelector<HTMLInputElement>('[role="combobox"]')!; }
function type(value: string) {
  act(() => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(input(), value);
    input().dispatchEvent(new Event("input", { bubbles: true }));
  });
}
function key(value: string) {
  act(() => input().dispatchEvent(new KeyboardEvent("keydown", { key: value, bubbles: true })));
}

it.each(["Shop", "ADDR-2", "Meru", "Station"])("searches loaded addresses by %s and selects their existing identifier", (query) => {
  render();
  expect(input().value).toBe("Depot");
  act(() => input().focus());
  expect(select).not.toHaveBeenCalled();
  type(query);
  expect(container.querySelectorAll('[role="option"]')).toHaveLength(1);
  key("ArrowDown");
  key("Enter");
  expect(select).toHaveBeenCalledExactlyOnceWith("ADDR-2");
});

it("does not save arbitrary text or change the address on dismissal", () => {
  render();
  act(() => input().focus());
  type("Not a saved address");
  expect(container.textContent).toContain("No addresses found.");
  key("Enter");
  key("Escape");
  expect(select).not.toHaveBeenCalled();
  expect(input().value).toBe("Depot");
});

it("preserves a restored identifier that is absent from the loaded choices", () => {
  render("RESTORED-ADDRESS");
  expect(input().value).toBe("RESTORED-ADDRESS");
  act(() => input().focus());
  expect(container.querySelectorAll('[role="option"]')).toHaveLength(2);
  expect(select).not.toHaveBeenCalled();
});

it("supports clearing and prevents editing while addresses load", () => {
  render("ADDR-1", true);
  expect(input().disabled).toBe(true);
  const clear = container.querySelector<HTMLButtonElement>('[aria-label="Clear shipping address"]')!;
  expect(clear.disabled).toBe(true);
  render();
  act(() => clear.click());
  expect(select).toHaveBeenCalledExactlyOnceWith("");
});

it("shows empty state and does not retain another customer's search options", () => {
  render();
  act(() => input().focus());
  render("", false, []);
  expect(container.querySelectorAll('[role="option"]')).toHaveLength(0);
  expect(container.textContent).toContain("No saved addresses");
  key("ArrowDown");
  key("Enter");
  expect(select).not.toHaveBeenCalled();
});
