// @vitest-environment jsdom
import { act } from "react";
import { createRoot } from "react-dom/client";
import { expect, it, vi } from "vitest";
import { GatewayPaymentDialog } from "../components/CheckoutDialog";
import type { GatewayPaymentLinkDTO } from "../types";

it("keeps C2B matching, amount editing and pending dismissal safeguards in the shared dialog", async () => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  const node = document.body.appendChild(document.createElement("div"));
  const root = createRoot(node);
  const attach = vi.fn(), close = vi.fn(), amount = vi.fn();
  const render = (status?: string) => act(async () => root.render(<GatewayPaymentDialog
    inputAmount="40.00" amountMinor={4000} maxMinor={10000} precision={2} currency="KES"
    onAmountChange={amount} mode={{ mode_of_payment: "Depot Paybill", payment_gateway: "Configured gateway" }}
    phone="0712345678" onPhoneChange={vi.fn()} onInitiateStk={vi.fn()}
    c2bQuery="TEST" c2bLoading={false} onSearchChange={vi.fn()}
    c2bResults={[{ name: "exact", transaction_id: "EXACT", amount: 40 }, { name: "other", transaction_id: "OTHER", amount: 100 }]}
    onAttachC2b={attach} onClose={close} onCancel={vi.fn()} onCheckStatus={vi.fn()}
    gatewayLink={status ? { name: "L1", amount: 40, status } as GatewayPaymentLinkDTO : undefined} />));
  try {
    await render();
    expect(node.querySelector('[role="dialog"]')?.closest(".retail-theme")).not.toBeNull();
    const tabs = node.querySelectorAll<HTMLButtonElement>('[role="tab"]');
    await act(async () => tabs[1].click());
    expect(tabs[1].getAttribute("aria-selected")).toBe("true");
    expect(node.querySelector<HTMLInputElement>("input")?.value).toBe("40.00");
    const results = [...node.querySelectorAll("button")];
    const mismatch = results.find(button => button.textContent?.includes("OTHER"))!;
    const exact = results.find(button => button.textContent?.includes("EXACT"))!;
    expect(mismatch.disabled).toBe(true);
    await act(async () => mismatch.click());
    expect(attach).not.toHaveBeenCalled();
    await act(async () => exact.click());
    expect(attach).toHaveBeenCalledWith(expect.objectContaining({ name: "exact" }));
    await render("Pending");
    expect(node.querySelector("input")).toBeNull();
    expect(node.querySelector('[role="tab"]')).toBeNull();
    expect(node.textContent).toContain("Awaiting payment");
    expect(node.textContent).not.toContain("0712345678");
    expect(node.querySelector<HTMLButtonElement>('[aria-label="Close gateway payment"]')?.disabled).toBe(true);
    await act(async () => node.querySelector('[role="dialog"]')!.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true })));
    expect(close).not.toHaveBeenCalled();
    await render("Expired");
    expect(node.textContent).toContain("Check the payment outcome before retrying");
    expect(node.querySelector("input")).not.toBeNull();
    await render("Paid");
    expect(node.textContent).toContain("Payment verified");
    expect(node.querySelector("input")).toBeNull();
  } finally {
    await act(async () => root.unmount());
    node.remove();
  }
});
