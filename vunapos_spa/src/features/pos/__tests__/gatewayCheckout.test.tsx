// @vitest-environment jsdom
import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, expect, it, vi } from "vitest";
import { CheckoutDialog } from "../components/CheckoutDialog";
import type { CheckoutFieldDefinition, GatewayPaymentLinkDTO, InvoiceDTO } from "../types";

let notify: (link: GatewayPaymentLinkDTO) => void;
vi.mock("../hooks/useGatewayPaymentRealtime", () => ({
  useGatewayPaymentRealtime: (listener: typeof notify) => { notify = listener; },
}));
vi.mock("../stores/cartStore", () => ({ useCartStore: () => false }));
let cleanup: () => Promise<void>;
afterEach(async () => { await cleanup?.(); });

async function setup(openGateway = true, checkoutFields: CheckoutFieldDefinition[] = [], showShippingAddress = true, addressRequired = false, onRefreshPricing?: (points: number) => Promise<InvoiceDTO | null>) {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  const node = document.createElement("div");
  document.body.append(node);
  const root = createRoot(node);
  cleanup = async () => { await act(async () => root.unmount()); node.remove(); };
  const confirm = vi.fn();
  const pending = { name: "LINK-1", mode_of_payment: "Mobile", source_name: "REQ-1",
    source_doctype: "KE Payment Request", status: "Pending", amount: 100 } as GatewayPaymentLinkDTO;
  const initiate = vi.fn(async ({ amount }: { amount: number }) => ({ ...pending, amount }));
  const attach = vi.fn(async () => ({ ...pending, source_doctype: "KE C2B Payment Register", status: "Paid" }));
  await act(async () => root.render(<CheckoutDialog isOpen allowCreditSales checkoutFields={checkoutFields}
    showShippingAddress={showShippingAddress} shippingAddressRequired={{ "Sales Invoice": addressRequired }} presentation={{
    invoice: { name: "TEST", doctype: "Sales Invoice", items: [], taxes: [{ description: "VAT account", tax_amount: 12 }, { description: "Levy account", tax_amount: 8 }], totals: { net_total: 80, total_taxes_and_charges: 20, grand_total: 100 } } as unknown as InvoiceDTO,
    isSubmitting: false,
  }} modesOfPayment={[{ mode_of_payment: "Cash", default: 1 }, { mode_of_payment: "Mobile", payment_gateway: "Gateway" }]}
    onInitiateGatewayPayment={initiate} onAttachC2bGatewayPayment={attach} onRefreshPricing={onRefreshPricing}
    onSearchC2bGatewayPayments={async () => [{ name: "R1", transaction_id: "TEST-C2B", amount: 100 }]}
    onConfirm={confirm} onClear={vi.fn()} onClose={vi.fn()}
    onHold={vi.fn()} onPreviewLoyalty={vi.fn()} />));
  const button = (label: string) => [...node.querySelectorAll("button")].find(b => b.textContent?.trim() === label)!;
  if (openGateway) await act(async () => node.querySelector<HTMLButtonElement>('button[data-checkout-payment="F2"]')!.click());
  const input = node.querySelector<HTMLInputElement>('[aria-label="Mobile gateway amount"]')!;
  const type = async (value: string) => act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(input, value);
    input.dispatchEvent(new Event("input", { bubbles: true }));
  });
  const phone = async (value: string) => act(() => {
    const control = node.querySelector<HTMLInputElement>('[aria-label="Mobile phone number"]')!;
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(control, value);
    control.dispatchEvent(new Event("input", { bubbles: true }));
  });
  return { node, button, input, type, phone, confirm, initiate, attach, pending };
}

it.each([100, 120, 80, null])("checks fresh pricing before sending a payment request (total %s)", async (total) => {
  const refresh = vi.fn(async () => total === null ? null : ({ totals: { grand_total: total } } as InvoiceDTO));
  const { node, button, phone, initiate } = await setup(true, [], true, false, refresh);
  expect(refresh).not.toHaveBeenCalled();
  await phone("0712345678");
  await act(async () => button("Send payment request").click());
  expect(refresh).toHaveBeenCalledWith(0);
  expect(initiate).toHaveBeenCalledTimes(total === 100 ? 1 : 0);
  if (total !== 100) expect(node.textContent).toContain(total === null ? "Could not confirm" : "total has changed");
});

it("hides the shipping selector for depot profiles", async () => {
  const { node } = await setup(false, [], false);
  expect(node.querySelector('[aria-label="Shipping address"]')).toBeNull();
});

it("shows an empty address selector for field sales instead of silently hiding it", async () => {
  const { node } = await setup(false);
  expect(node.querySelector('[aria-label="Shipping address"]')).not.toBeNull();
  expect(node.querySelector<HTMLInputElement>('[aria-label="Shipping address"]')?.placeholder).toBe("No saved addresses");
});

it("blocks payment initiation and submission when a hidden required address is missing", async () => {
  const { node, confirm, initiate } = await setup(false, [], false, true);
  await act(async () => node.querySelector<HTMLButtonElement>('button[data-checkout-payment="F2"]')!.click());
  expect(node.querySelector('[aria-label="Mobile phone number"]')).toBeNull();
  await act(async () => node.querySelector<HTMLButtonElement>('[data-checkout-complete]')!.click());
  expect(confirm).not.toHaveBeenCalled();
  expect(initiate).not.toHaveBeenCalled();
});

it("identifies a missing gateway phone before sending a payment request", async () => {
  const { node, button, phone, initiate } = await setup();
  await act(() => button("Send payment request").click());
  const input = node.querySelector<HTMLInputElement>('[aria-label="Mobile phone number"]')!;
  expect(initiate).not.toHaveBeenCalled();
  expect(input.getAttribute("aria-invalid")).toBe("true");
  expect(document.activeElement).toBe(input);
  await phone("0712345678");
  expect(input.getAttribute("aria-invalid")).toBe("false");
  expect(node.textContent).not.toContain("Enter the customer phone number.");
});
it("marks required checkout details and clears the error after correction", async () => {
  const { node, confirm } = await setup(false, [{ doctype:"Sales Invoice", fieldname:"custom_note", label:"Delivery note", fieldtype:"Data", required:true }]);
  const input = node.querySelector<HTMLInputElement>('[aria-label="Delivery note"]')!;
  expect(input.getAttribute("aria-invalid")).toBeNull();
  await act(async () => node.querySelector<HTMLButtonElement>('[data-checkout-complete]')!.click());
  expect(confirm).not.toHaveBeenCalled();
  expect(input.getAttribute("aria-invalid")).toBe("true");
  expect(node.textContent).toContain("Delivery note is required.");
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,"value")!.set!.call(input,"Leave at reception");
    input.dispatchEvent(new Event("input",{bubbles:true}));
  });
  expect(input.getAttribute("aria-invalid")).toBeNull();
  expect(node.textContent).not.toContain("Delivery note is required.");
});

it("only mounts the payment form after validation and accepts Back while waiting", async () => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  const node = document.createElement("div");
  document.body.append(node);
  const root = createRoot(node);
  // jsdom doesn't implement the browser's modal top layer.
  const proto = HTMLDialogElement.prototype;
  Object.defineProperties(proto, {
    showModal: { configurable: true, value() { this.setAttribute("open", ""); } },
    close: { configurable: true, value() { this.removeAttribute("open"); } },
  });
  cleanup = async () => {
    await act(async () => root.unmount());
    Reflect.deleteProperty(proto, "showModal");
    Reflect.deleteProperty(proto, "close");
    node.remove();
  };
  const onClose = vi.fn(), onConfirm = vi.fn(), initiate = vi.fn();
  const render = (validating: boolean) => act(async () => root.render(<CheckoutDialog isOpen validating={validating}
    presentation={{ invoice: { name: "Draft", doctype: "Sales Invoice", items: [], totals: { grand_total: 100 } } as unknown as InvoiceDTO, isSubmitting: false }}
    modesOfPayment={[{ mode_of_payment: "Mobile", payment_gateway: "Gateway" }]} onInitiateGatewayPayment={initiate}
    onConfirm={onConfirm} onClear={vi.fn()} onClose={onClose} onHold={vi.fn()} onPreviewLoyalty={vi.fn()} />));
  await render(true);
  expect(node.querySelector('[role="dialog"]')).not.toBeNull();
  const payment = node.querySelector("[data-checkout-payment]")!;
  expect(payment).not.toBeNull();
  expect(payment.matches(":disabled")).toBe(true);
  await act(async () => (payment as HTMLButtonElement).click());
  await act(async () => node.querySelector("button")!.click());
  expect(onClose).toHaveBeenCalledOnce();
  expect(initiate).not.toHaveBeenCalled();
  expect(onConfirm).not.toHaveBeenCalled();
  await render(false);
  expect(node.querySelector("[data-checkout-payment]")).toBe(payment);
  expect(payment.matches(":disabled")).toBe(false);
});

it("shows compact aggregated taxes and emphasizes checkout totals", async () => {
  const { node } = await setup(false);
  const row = (label: string) => [...node.querySelectorAll("span")].find(span => span.textContent === label)!.parentElement!;
  expect(row("Subtotal").classList.contains("text-xs")).toBe(true);
  expect(row("Taxes").textContent).toContain("20.00");
  expect(node.textContent).not.toContain("VAT account");
  expect(node.textContent).not.toContain("Levy account");
  expect(row("Grand total").classList.contains("text-base")).toBe(true);
  expect(row("Paid").classList.contains("font-semibold")).toBe(true);
  expect(row("Balance").classList.contains("font-semibold")).toBe(true);
  const paymentButton = node.querySelector('[aria-label="Allocate all to Cash"]')!;
  expect(paymentButton.querySelector("span.lg\\:inline")?.textContent).toBe("Cash");
  expect(paymentButton.querySelector("svg.lg\\:hidden")).not.toBeNull();
});

it("jumps directly to payment rows, preserving a split without prompting or submitting", async () => {
  const { node, confirm, initiate } = await setup(false);
  expect(node.querySelector('[data-checkout-complete]')?.closest(".retail-theme")).not.toBeNull();
  const press = async (key: string) => act(async () => {
    document.activeElement!.dispatchEvent(new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true }));
  });
  await press("F1");
  expect(document.activeElement?.getAttribute("aria-label")).toBe("Cash amount");
  await press("Enter");
  expect(confirm).not.toHaveBeenCalled();
  await press("F8");
  expect(document.activeElement?.hasAttribute("data-checkout-complete")).toBe(true);
  await press("F1");
  const cash = document.activeElement as HTMLInputElement;
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(cash, "40");
    cash.dispatchEvent(new Event("input", { bubbles: true }));
  });
  await press("F2");
  expect(Number(node.querySelector<HTMLInputElement>('[aria-label="Mobile gateway amount"]')!.value)).toBe(60);
  expect(Number(cash.value)).toBe(40);
  expect(initiate).not.toHaveBeenCalled();
  expect(confirm).not.toHaveBeenCalled();
});

it("submits the verified full gateway payment once, never while pending", async () => {
  const { button, input, phone, confirm, pending } = await setup();
  expect(input.value).toBe("100.00");
  await phone("0712345678");
  await act(async () => button("Send payment request").click());
  expect(input.isConnected).toBe(false);
  expect(document.querySelector('[role="dialog"]:not([inert]) [role="status"]')?.textContent).toContain("Awaiting payment");
  expect(document.querySelector<HTMLButtonElement>('[aria-label="Back to cart"]')?.disabled).toBe(true);
  expect(document.querySelector<HTMLButtonElement>('[aria-label="Enable credit sale"]')?.disabled).toBe(true);
  expect(button("Cancel request").disabled).toBe(false);
  expect(confirm).not.toHaveBeenCalled();
  const paid = { ...pending, status: "Paid" };
  await act(async () => notify(paid));
  await act(async () => notify(paid));
  expect(confirm).toHaveBeenCalledTimes(1);
  expect(confirm.mock.calls[0][0]).toEqual([expect.objectContaining({
    mode_of_payment: "Mobile", amount: 100, gateway_payment_link: pending.name,
  })]);
});

it("disables payments for credit sales and submits no checkout payment", async () => {
  const { node, confirm, initiate } = await setup(false);
  const credit = node.querySelector<HTMLButtonElement>('[aria-label="Enable credit sale"]')!;
  const track = credit.querySelector<HTMLElement>('[data-credit-switch-track]')!;
  const label = [...credit.querySelectorAll("span")].find(span => span.textContent === "Credit sale")!;
  expect(credit.getAttribute("aria-checked")).toBe("false");
  expect(track.classList.contains("bg-outline-variant")).toBe(true);
  expect(track.classList.contains("bg-primary")).toBe(false);
  const cash = node.querySelector<HTMLInputElement>('[aria-label="Cash amount"]')!;
  const gateway = node.querySelector<HTMLButtonElement>('button[data-checkout-payment="F2"]')!;
  await act(async () => label.click());
  expect(credit.getAttribute("aria-checked")).toBe("true");
  expect(track.classList.contains("bg-primary")).toBe(true);
  expect(track.classList.contains("bg-outline-variant")).toBe(false);
  expect([...node.querySelectorAll('[role="status"]')].some(status => status.textContent === "Credit sale")).toBe(false);
  expect(cash.disabled).toBe(true);
  expect(cash.value).toBe("");
  expect(gateway.disabled).toBe(true);
  await act(async () => gateway.click());
  expect(initiate).not.toHaveBeenCalled();
  await act(async () => credit.click());
  expect(credit.getAttribute("aria-checked")).toBe("false");
  expect(track.classList.contains("bg-outline-variant")).toBe(true);
  expect(cash.disabled).toBe(false);
  expect(Number(cash.value.replace(/,/g, ""))).toBe(100);
  await act(async () => credit.click());
  await act(async () => node.querySelector<HTMLButtonElement>('[data-checkout-complete]')!.click());
  expect(confirm).toHaveBeenCalledTimes(1);
  expect(confirm.mock.calls[0][0]).toEqual([]);
  expect(confirm.mock.calls[0][2]).toBe(true);
});

it.each([100, 120])("checks pricing before attaching C2B (total %s)", async (total) => {
  const refresh = vi.fn(async () => ({ totals: { grand_total: total } } as InvoiceDTO));
  const { node, button, confirm, attach } = await setup(true, [], true, false, refresh);
  await act(async () => button("C2B Payment").click());
  const search = node.querySelector<HTMLInputElement>('[aria-label="Mobile C2B search"]')!;
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(search, "TEST");
    search.dispatchEvent(new Event("input", { bubbles: true }));
  });
  await act(async () => { await new Promise(resolve => setTimeout(resolve, 350)); });
  const receipt = [...node.querySelectorAll("button")].find(b => b.textContent?.includes("TEST-C2B"))!;
  await act(async () => receipt.click());
  expect(refresh).toHaveBeenCalledOnce();
  if (total !== 100) {
    expect(attach).not.toHaveBeenCalled();
    expect(confirm).not.toHaveBeenCalled();
    expect(node.textContent).toContain("total has changed");
    return;
  }
  expect(attach).toHaveBeenCalledWith(expect.objectContaining({ amount: 100 }));
  expect(confirm).toHaveBeenCalledTimes(1);
});

it("rejects excess and invalid amounts and keeps a partial receipt when selecting cash", async () => {
  const { node, button, type, phone, initiate, confirm, pending } = await setup();
  for (const value of ["0", "101", "1.005"]) {
    await type(value);
    expect(button("Send payment request").disabled).toBe(true);
  }
  await type("40");
  await phone("0712345678");
  await act(async () => button("Send payment request").click());
  expect(initiate).toHaveBeenCalledWith(expect.objectContaining({ amount: 40 }));
  await act(async () => notify({ ...pending, status: "Paid", amount: 40 }));
  expect(confirm).not.toHaveBeenCalled();
  await act(async () => node.querySelector<HTMLButtonElement>('button[aria-pressed]')!.click());
  expect(node.querySelector<HTMLInputElement>('[aria-label="Cash amount"]')!.value).toBe("60");
  expect(node.querySelector<HTMLInputElement>('[aria-label="Mobile amount"]')!.value).toBe("40");
});
