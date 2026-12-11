import { isScannerEditableTarget } from "../../lib/keyboardScanner";
import type { UnitShortcut } from "./unitShortcutContext";

/** Mounted only on the selling workspace. Window capture (the scanner) runs first. */
export function bindSellingShortcuts(
  root: HTMLElement,
  revealCart: () => void,
  unitKey: UnitShortcut = "F6"
) {
  const keydown = (event: KeyboardEvent) => {
    const cartAction = event.shiftKey && (event.key === "F8" || event.key === "Delete");
    if (
      event.defaultPrevented ||
      event.altKey ||
      event.ctrlKey ||
      event.metaKey ||
      (event.shiftKey && !cartAction) ||
      event.isComposing ||
      document.hidden ||
      !cartAction && !(unitKey !== "Disabled" && event.key === unitKey) &&
      !["F2", "F4", "F8", "ArrowDown", "ArrowUp", "Enter", "Escape"].includes(
        event.key
      ) ||
      document.querySelector(
        '[aria-modal="true"], [role="dialog"], [role="alertdialog"], dialog[open], [role="listbox"]'
      )
    )
      return;
    const search = root.querySelector<HTMLInputElement>("#item-search");
    const target = document.activeElement;
    if (!search || (target !== search && isScannerEditableTarget(target)))
      return;
    const result =
      target instanceof HTMLButtonElement &&
      root.contains(target) &&
      target.hasAttribute("data-sale-result");
    const focusSearch = () => {
      search.focus();
      search.select();
    };
    const handled = () => {
      event.preventDefault();
      event.stopPropagation();
    };
    if (cartAction) {
      if (isScannerEditableTarget(target) || isScannerEditableTarget(event.target)) return;
      const action = root.querySelector<HTMLButtonElement>(
        event.key === "F8" ? "button[data-hold-sale]:enabled" : "button[data-clear-cart]:enabled"
      );
      if (!action) return;
      handled();
      if (!event.repeat) action.click();
      return;
    }
    if (unitKey !== "Disabled" && event.key === unitKey) {
      const selector = "[data-cart-row-id][data-last-added] [data-sale-unit]:not(:disabled)";
      let unit = root.querySelector<HTMLElement>(selector);
      if (!unit) return;
      handled();
      if (event.repeat) return;
      if (!unit.getClientRects().length) {
        revealCart();
        unit = document.querySelector<HTMLElement>(`[role="dialog"][aria-label="Cart"] ${selector}`);
      }
      unit?.focus();
      if (unit instanceof HTMLSelectElement) {
        // Some embedded browsers support keyboard focus but not showPicker.
        try { unit.showPicker?.(); } catch { /* Keep the native select focused. */ }
      }
      return;
    }
    switch (event.key) {
      case "F2":
        handled();
        if (!event.repeat) focusSearch();
        break;
      case "F4": {
        const qty = root.querySelector<HTMLInputElement>(
          "[data-cart-row-id][data-last-added] [data-sale-qty]:enabled"
        );
        if (!qty) return;
        handled();
        if (event.repeat) return;
        if (!qty.getClientRects().length) revealCart();
        const visible = qty.getClientRects().length
          ? qty
          : document.querySelector<HTMLInputElement>(
              '[role="dialog"][aria-label="Cart"] [data-last-added] [data-sale-qty]:enabled'
            );
        visible?.focus();
        visible?.select();
        break;
      }
      case "F8": {
        const checkout = root.querySelector<HTMLButtonElement>(
          "button[data-review-checkout]:enabled"
        );
        if (!checkout) return;
        handled();
        if (!event.repeat) checkout.click();
        break;
      }
      case "ArrowDown":
      case "ArrowUp": {
        if (target !== search && !result) return;
        const buttons = Array.from(
          root.querySelectorAll<HTMLButtonElement>(
            "button[data-sale-result]:enabled"
          )
        );
        if (!buttons.length) return;
        const index = buttons.indexOf(target as HTMLButtonElement);
        const next =
          event.key === "ArrowDown"
            ? Math.min(index + 1, buttons.length - 1)
            : index < 0
            ? buttons.length - 1
            : Math.max(index - 1, 0);
        handled();
        buttons[next].focus();
        break;
      }
      case "Enter":
        if (!result) return; // Enter in the search field belongs to barcode lookup.
        handled();
        if (!event.repeat) {
          focusSearch();
          target.click();
        }
        break;
      case "Escape":
        if (result) {
          handled();
          focusSearch();
        }
        break;
    }
  };
  document.addEventListener("keydown", keydown, true);
  return () => document.removeEventListener("keydown", keydown, true);
}
