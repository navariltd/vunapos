// @vitest-environment jsdom
import { act } from "react";
import { createRoot } from "react-dom/client";
import { expect, it, vi } from "vitest";
import { InvoicesPage } from "../components/InvoicesPage";

vi.mock("frappe-react-sdk", () => ({ useFrappeGetCall: () => ({}) }));

it("searches held drafts by invoice or customer and sends the selected invoice to Edit or Checkout", async () => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  const host = document.createElement("div");
  const root = createRoot(host);
  const restore = vi.fn();
  const checkout = vi.fn();
  const draft = { name: "SINV-101", doctype: "Sales Invoice", customer: "CUST-91", customer_name: "Rose Shop" };
  const others = [{ ...draft, name: "SINV-102" }, { ...draft, name: "INV-101", customer_name: "Lily Shop" }];
  const click = async (label: string) => {
    const button = [...host.querySelectorAll("button")].find(el => el.textContent?.trim() === label);
    expect(button).toBeDefined();
    await act(async () => button!.click());
  };
  async function filter(label: string, value: string) {
    const input = host.querySelector<HTMLInputElement>(`input[placeholder="${label}"]`)!;
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(input, value);
      input.dispatchEvent(new Event("input", { bubbles: true }));
    });
  }

  try {
    await act(async () => root.render(<InvoicesPage posProfile="Retail" paymentModes={[]}
      heldInvoices={[draft, ...others]} heldLoading={false} onBack={() => {}}
      onRestoreHeld={restore} onCheckoutHeld={checkout} />));
    await click("Draft Invoices");
    await filter("Invoice or customer…", "SINV-101");
    await act(async () => { await new Promise(resolve => setTimeout(resolve, 350)); });
    expect(host.querySelectorAll("tbody tr")).toHaveLength(1);
    await click("Edit");
    await click("Checkout");
    expect(restore).toHaveBeenCalledExactlyOnceWith(draft);
    expect(checkout).toHaveBeenCalledExactlyOnceWith(draft);
  } finally {
    await act(async () => root.unmount());
    localStorage.clear();
  }
});
