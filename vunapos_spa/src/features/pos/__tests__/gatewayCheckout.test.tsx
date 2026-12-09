// @vitest-environment jsdom
import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, expect, it, vi } from "vitest";
import { CheckoutDialog } from "../components/CheckoutDialog";
import type { GatewayPaymentLinkDTO, InvoiceDTO } from "../types";

let notify: (link: GatewayPaymentLinkDTO) => void;
vi.mock("../hooks/useGatewayPaymentRealtime", () => ({
  useGatewayPaymentRealtime: (listener: typeof notify) => { notify = listener; },
}));
vi.mock("../stores/cartStore", () => ({ useCartStore: () => false }));
let cleanup: () => Promise<void>;
afterEach(async () => { await cleanup?.(); });

async function setup() {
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
  await act(async () => root.render(<CheckoutDialog isOpen presentation={{
    invoice: { name: "TEST", doctype: "Sales Invoice", items: [], taxes: [], totals: { grand_total: 100 } } as unknown as InvoiceDTO,
    isSubmitting: false,
  }} modesOfPayment={[{ mode_of_payment: "Cash", default: 1 }, { mode_of_payment: "Mobile", payment_gateway: "Gateway" }]}
    onInitiateGatewayPayment={initiate} onAttachC2bGatewayPayment={attach}
    onSearchC2bGatewayPayments={async () => [{ name: "R1", transaction_id: "TEST-C2B", amount: 100 }]}
    onConfirm={confirm} onClear={vi.fn()} onClose={vi.fn()}
    onHold={vi.fn()} onPreviewLoyalty={vi.fn()} />));
  const button = (label: string) => [...node.querySelectorAll("button")].find(b => b.textContent?.trim() === label)!;
  await act(async () => button("Mobile").click());
  const input = node.querySelector<HTMLInputElement>('[aria-label="Mobile gateway amount"]')!;
  const type = async (value: string) => act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(input, value);
    input.dispatchEvent(new Event("input", { bubbles: true }));
  });
  return { node, button, input, type, confirm, initiate, attach, pending };
}

it("submits the verified full gateway payment once, never while pending", async () => {
  const { button, input, confirm, pending } = await setup();
  expect(input.value).toBe("100.00");
  await act(async () => button("Send STK").click());
  expect(input.isConnected).toBe(false);
  expect(document.querySelector('[role="dialog"] [role="status"]')?.textContent).toContain("Waiting for payment confirmation");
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

it("completes a sale when a matching full C2B receipt is attached", async () => {
  const { node, button, confirm, attach } = await setup();
  await act(async () => button("C2B Payment").click());
  const search = node.querySelector<HTMLInputElement>('[aria-label="Mobile C2B search"]')!;
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(search, "TEST");
    search.dispatchEvent(new Event("input", { bubbles: true }));
  });
  await act(async () => { await new Promise(resolve => setTimeout(resolve, 350)); });
  const receipt = [...node.querySelectorAll("button")].find(b => b.textContent?.includes("TEST-C2B"))!;
  await act(async () => receipt.click());
  expect(attach).toHaveBeenCalledWith(expect.objectContaining({ amount: 100 }));
  expect(confirm).toHaveBeenCalledTimes(1);
});

it("rejects excess and invalid amounts and keeps a partial receipt when selecting cash", async () => {
  const { node, button, type, initiate, confirm, pending } = await setup();
  for (const value of ["0", "101", "1.005"]) {
    await type(value);
    expect(button("Send STK").disabled).toBe(true);
  }
  await type("40");
  await act(async () => button("Send STK").click());
  expect(initiate).toHaveBeenCalledWith(expect.objectContaining({ amount: 40 }));
  await act(async () => notify({ ...pending, status: "Paid", amount: 40 }));
  expect(confirm).not.toHaveBeenCalled();
  await act(async () => node.querySelector<HTMLButtonElement>('button[aria-pressed]')!.click());
  expect(node.querySelector<HTMLInputElement>('[aria-label="Cash amount"]')!.value).toBe("60");
  expect(node.querySelector<HTMLInputElement>('[aria-label="Mobile amount"]')!.value).toBe("40");
});
