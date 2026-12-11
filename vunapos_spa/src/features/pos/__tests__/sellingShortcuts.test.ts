// @vitest-environment jsdom
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { bindSellingShortcuts } from "../sellingShortcuts";
import { subscribeHardwareScanner } from "../../../lib/keyboardScanner";

let teardown: () => void;
let root: HTMLElement;
const key = (key: string, options: KeyboardEventInit = {}) =>
  document.activeElement!.dispatchEvent(
    new KeyboardEvent("keydown", {
      key,
      bubbles: true,
      cancelable: true,
      ...options,
    })
  );
const input = () => root.querySelector<HTMLInputElement>("#item-search")!;
beforeEach(() => {
  root = document.createElement("main");
  root.innerHTML =
    '<input id="item-search" value="milk"><button data-sale-result disabled></button><button data-sale-result>A</button><button data-sale-result>B</button><div data-cart-row-id="a" data-last-added><input data-sale-qty></div><button data-review-checkout>Checkout</button>';
  document.body.append(root);
  teardown = bindSellingShortcuts(root, vi.fn());
});
afterEach(() => {
  teardown();
  root.remove();
});
it("selects the query, navigates enabled results and adds only the chosen one", () => {
  key("F2");
  expect(document.activeElement).toBe(input());
  expect(input().selectionEnd).toBe(4);
  expect(key("Enter")).toBe(true); // left to the exact barcode handler
  key("ArrowDown");
  expect(document.activeElement?.textContent).toBe("A");
  key("ArrowDown");
  expect(document.activeElement?.textContent).toBe("B");
  key("ArrowUp");
  expect(document.activeElement?.textContent).toBe("A");
  const add = vi.fn();
  document.activeElement!.addEventListener("click", add);
  key("Enter");
  expect(add).toHaveBeenCalledOnce();
  expect(document.activeElement).toBe(input());
  key("ArrowDown");
  key("Escape");
  expect(add).toHaveBeenCalledOnce();
  expect(document.activeElement).toBe(input());
});
it.each(["F6", "F5", "Disabled"] as const)("uses only the profile's selling unit shortcut (%s)", (setting) => {
  teardown();
  teardown = bindSellingShortcuts(root, vi.fn(), setting);
  root.querySelector("[data-last-added]")!.insertAdjacentHTML("beforeend", "<select data-sale-unit><option>Carton</option></select>");
  const select = root.querySelector("select")!;
  vi.spyOn(select, "getClientRects").mockReturnValue({ length: 1 } as DOMRectList);
  const show = vi.fn();
  select.showPicker = show;
  input().focus();
  for (const shortcut of ["F5", "F6"]) {
    expect(key(shortcut)).toBe(shortcut !== setting);
    input().focus();
  }
  expect(show).toHaveBeenCalledTimes(setting === "Disabled" ? 0 : 1);
});
it.each([["F8", "data-hold-sale"], ["Delete", "data-clear-cart"]])(
  "Shift+%s invokes only the enabled cart action, outside editors and dialogs", (combo, attribute) => {
    const act = document.createElement("button");
    act.setAttribute(attribute, "");
    root.append(act);
    const click = vi.fn();
    act.onclick = click;
    const press = (extra = {}) => key(combo, { shiftKey: true, ...extra });
    input().focus();
    press();
    input().blur();
    act.disabled = true;
    press();
    act.disabled = false;
    root.insertAdjacentHTML("beforeend", '<div role="alertdialog"></div>');
    press();
    root.lastElementChild!.remove();
    press({ ctrlKey: true });
    press({ repeat: true });
    expect(click).not.toHaveBeenCalled();
    expect(press()).toBe(false);
    expect(click).toHaveBeenCalledOnce();
  }
);
it("gives scanner capture priority over the highlighted product", () => {
  key("F2");
  key("ArrowDown");
  const add = vi.fn(),
    scanned = vi.fn();
  document.activeElement!.addEventListener("click", add);
  const stop = subscribeHardwareScanner(window, scanned, () => false);
  try {
    for (const char of "123456") key(char);
    key("Enter");
    expect(scanned).toHaveBeenCalledWith("123456");
    expect(add).not.toHaveBeenCalled();
  } finally {
    stop();
  }
});
it("respects quantity locks and does not open checkout from a field or a modal", () => {
  const qty = root.querySelector<HTMLInputElement>("[data-sale-qty]")!;
  vi.spyOn(qty, "getClientRects").mockReturnValue({ length: 1 } as DOMRectList);
  qty.disabled = true;
  key("F4");
  expect(document.activeElement).not.toBe(qty);
  qty.disabled = false;
  key("F4");
  expect(document.activeElement).toBe(qty);
  const checkout = root.querySelector<HTMLButtonElement>(
    "[data-review-checkout]"
  )!;
  const review = vi.fn();
  checkout.onclick = review;
  key("F8");
  qty.blur();
  root.insertAdjacentHTML("beforeend", '<div role="dialog"></div>');
  key("F2");
  key("F8");
  expect(document.activeElement).not.toBe(input());
  root.lastElementChild!.remove();
  key("F8", { repeat: true });
  key("F8", { altKey: true });
  checkout.disabled = true;
  key("F8");
  expect(review).not.toHaveBeenCalled();
  checkout.disabled = false;
  key("F8");
  expect(review).toHaveBeenCalledOnce();
  checkout.removeAttribute("data-review-checkout");
  key("F8");
  expect(review).toHaveBeenCalledOnce();
});
