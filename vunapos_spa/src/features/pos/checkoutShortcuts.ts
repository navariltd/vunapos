import type { KeyboardEvent } from "react";
import { isScannerEditableTarget } from "../../lib/keyboardScanner";

export function checkoutShortcut(event: KeyboardEvent<HTMLDivElement>) {
  const root = event.currentTarget;
  if (event.defaultPrevented || event.nativeEvent.isComposing || event.altKey ||
      event.metaKey || event.ctrlKey || root.inert || !(event.target instanceof HTMLElement)) return;
  // Other checkout overlays (approval, clear confirmation, gateway, link search)
  // own the keyboard until dismissed.
  if (Array.from(document.querySelectorAll('[aria-modal="true"], [role="dialog"], [role="alertdialog"], dialog[open], [role="listbox"]'))
      .some(el => !el.contains(root))) return;
  const editor = isScannerEditableTarget(event.target);
  let target: HTMLElement | undefined | null;
  let activate = false;
  if (!event.shiftKey && /^F[1-7]$/.test(event.key)) {
    target = root.querySelector(`[data-checkout-payment="${event.key}"]:enabled`);
    // An unassigned key must not refresh or navigate away from an open sale.
    event.preventDefault();
    activate = target instanceof HTMLButtonElement;
  } else if (!event.shiftKey && event.key === "F8") {
    target = root.querySelector("[data-checkout-complete]:enabled");
  } else if (event.shiftKey && !editor && ["Delete", "F8"].includes(event.key)) {
    target = root.querySelector(event.key === "Delete" ? "[data-checkout-clear]:enabled" : "[data-checkout-hold]:enabled");
    activate = true;
  } else if (!event.shiftKey && !editor && event.key === "Escape") {
    target = root.querySelector("[data-checkout-close]:enabled");
    activate = true;
  }
  if (!target) return;
  event.preventDefault();
  event.stopPropagation();
  if (event.repeat) return;
  if (activate) target.click();
  else {
    target.focus();
    if (target instanceof HTMLInputElement) target.select();
  }
}
