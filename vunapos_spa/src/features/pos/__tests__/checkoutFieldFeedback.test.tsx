// @vitest-environment jsdom
import { act, type ComponentProps } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { CheckoutDialog } from "../components/CheckoutDialog";
import type { InvoiceDTO } from "../types";

const state = vi.hoisted(() => ({ invoice: null as InvoiceDTO | null, isMutating: false }));
vi.mock("../stores/cartStore", () => ({ useCartStore: (select: (value: typeof state) => unknown) => select(state) }));
vi.mock("../hooks/useGatewayPaymentRealtime", () => ({ useGatewayPaymentRealtime: () => {} }));

describe("checkout field feedback", () => {
  let host: HTMLDivElement;
  let root: ReturnType<typeof createRoot>;
  const confirm = vi.fn();
  let frames: FrameRequestCallback[];
  beforeEach(() => {
    vi.clearAllMocks();
    Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
    frames = [];
    vi.stubGlobal("requestAnimationFrame", (callback: FrameRequestCallback) => { frames.push(callback); return frames.length; });
    Element.prototype.scrollIntoView = vi.fn();
    state.invoice = { doctype: "Sales Invoice", name: "Draft", items: [], taxes: [], payments: [],
      totals: { grand_total: 100, rounded_total: 100 } } as unknown as InvoiceDTO;
    host = document.body.appendChild(document.createElement("div"));
    root = createRoot(host);
  });
  afterEach(async () => {
    await act(async () => root.unmount());
    host.remove();
    vi.unstubAllGlobals();
  });
  const render = async (props: Partial<ComponentProps<typeof CheckoutDialog>> = {}) => {
    await act(async () => root.render(<CheckoutDialog isOpen posProfile="Till"
      modesOfPayment={[{ mode_of_payment: "Cash", default: 1 }]} onClose={vi.fn()}
      onClear={vi.fn()} onHold={vi.fn()} onConfirm={confirm} onPreviewLoyalty={vi.fn()} {...props} />));
  };
  const complete = async () => {
    await act(async () => host.querySelector<HTMLButtonElement>('[data-checkout-complete]')!.click());
    await act(async () => { frames.splice(0).forEach(callback => callback(0)); });
  };
  const change = async (input: HTMLInputElement, value: string) => {
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(input, value);
      input.dispatchEvent(new Event("input", { bubbles: true }));
    });
  };

  it("does not mark a valid credit due date red, and reveals a cleared date on completion", async () => {
    await render({ allowCreditSales: true, defaultSaleType: "Credit Sale" });
    const date = host.querySelector<HTMLInputElement>('[aria-label="Credit sale due date"]')!;
    expect(date.className).not.toContain("border-error");
    await change(date, "");
    await complete();
    expect(confirm).not.toHaveBeenCalled();
    expect(date.getAttribute("aria-invalid")).toBe("true");
    expect(document.activeElement).toBe(date);
    expect(host.querySelector("#checkout-date-error")?.textContent).toContain("Choose today");
    await change(date, "2099-01-01");
    expect(date.getAttribute("aria-invalid")).toBe("false");
    await complete();
    expect(confirm).toHaveBeenCalledOnce();
  });

  it("highlights a missing attachment and focuses its visible action, not the hidden file picker", async () => {
    await render({ checkoutFields: [{ doctype: "Sales Invoice", fieldname: "custom_lpo", fieldtype: "Attach", label: "LPO", required: true }] });
    await complete();
    const button = [...host.querySelectorAll("button")].find(node => node.textContent?.includes("Attach file"))!;
    expect(button.getAttribute("aria-invalid")).toBe("true");
    expect(document.activeElement).toBe(button);
    expect(button.parentElement?.parentElement?.className).toContain("border-error");
    expect(confirm).not.toHaveBeenCalled();
  });

  it("marks a missing bank reference red and removes feedback after correction", async () => {
    await render({ requireBankPaymentReference: true, modesOfPayment: [{ mode_of_payment: "Bank", default: 1, requires_reference: true }] });
    await complete();
    const reference = host.querySelector<HTMLInputElement>('[aria-label="Bank reference number"]')!;
    expect(reference.getAttribute("aria-invalid")).toBe("true");
    expect(document.activeElement).toBe(reference);
    expect(host.textContent).toContain("Enter the transaction reference.");
    expect(confirm).not.toHaveBeenCalled();
    await change(reference, "REFERENCE-001");
    expect(reference.getAttribute("aria-invalid")).toBe("false");
    await complete();
    expect(confirm).toHaveBeenCalledOnce();
  });

  it("shows actionable shipping feedback without exposing a profile-hidden selector", async () => {
    await render({ shippingAddressRequired: { "Sales Invoice": true }, showShippingAddress: false });
    await complete();
    const error = host.querySelector('[data-shipping-validation]');
    expect(error?.textContent).toContain("Add a primary address");
    expect(document.activeElement).toBe(error);
    expect(host.querySelector('[aria-label="Shipping address"]')).toBeNull();
    expect(confirm).not.toHaveBeenCalled();
  });
});
