// @vitest-environment jsdom
import { act, type ComponentProps } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, expect, it, vi } from "vitest";
import { ReceivePaymentGateway } from "../PaymentsPage";
import type { GatewayPaymentLinkDTO } from "../../pos/types";

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
let root: ReturnType<typeof createRoot>;
let host: HTMLDivElement;
const props = () => ({
  amount: 58,
  currency: "KES",
  busy: null,
  error: null,
  gatewayLink: null,
  mode: "M-Pesa",
  phone: "0712345678",
  reference: "TXN-1",
  onAmountChange: vi.fn(),
  onAttachC2b: vi.fn(),
  onCancel: vi.fn(),
  onCheckStatus: vi.fn(),
  onInitiateStk: vi.fn(),
  onPhoneChange: vi.fn(),
  onReferenceChange: vi.fn(),
});
async function mount(
  overrides: Partial<ComponentProps<typeof ReceivePaymentGateway>> = {},
) {
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
  const value = { ...props(), ...overrides };
  await act(async () => root.render(<ReceivePaymentGateway {...value} />));
  return value;
}
const button = (label: string) =>
  Array.from(host.querySelectorAll("button")).find(
    (el) => el.textContent?.trim() === label,
  )!;
const open = async () => act(async () => button("Verify payment").click());
it("reveals missing inputs without requesting payment and clears feedback after correction", async () => {
  const p = await mount({amount:0,phone:"",reference:""});
  await open();
  await act(async () => button("Send payment request").click());
  expect(p.onInitiateStk).not.toHaveBeenCalled();
  expect(document.activeElement?.getAttribute("aria-label")).toBe("Gateway payment amount");
  expect(host.textContent).toContain("Enter the customer phone number.");
  await act(async () => root.render(<ReceivePaymentGateway {...p} amount={58}/>));
  await act(async () => button("Send payment request").click());
  expect(document.activeElement?.getAttribute("aria-label")).toBe("Gateway customer phone number");
  await act(async () => root.render(<ReceivePaymentGateway {...p} amount={58} phone="0712345678"/>));
  expect(host.querySelector('[aria-invalid="true"]')).toBeNull();
  await act(async () => button("C2B Payment").click());
  await act(async () => button("Attach C2B").click());
  expect(p.onAttachC2b).not.toHaveBeenCalled();
  expect(host.textContent).toContain("Enter the transaction reference.");
});
afterEach(async () => {
  await act(async () => root?.unmount());
  host?.remove();
});
it("keeps gateway controls in the shared dialog and preserves direct C2B attachment", async () => {
  const p = await mount();
  expect(host.querySelector('[role="dialog"]')).toBeNull();
  await open();
  const dialog = host.querySelector('[role="dialog"]')!;
  expect(dialog.textContent).toContain("M-PESA payment");
  expect(dialog.parentElement?.className).toContain("backdrop-blur-sm");
  const tabs = dialog.querySelector('[role="tablist"]')!;
  const amountInput = dialog.querySelector('[aria-label="Gateway payment amount"]')!;
  expect(tabs.compareDocumentPosition(amountInput) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  expect(tabs.querySelectorAll("svg")).toHaveLength(2);
  expect(
    host
      .querySelector('[aria-label="Gateway payment amount"]')
      ?.getAttribute("disabled"),
  ).toBeNull();
  await act(async () => button("C2B Payment").click());
  expect(
    host.querySelector('input[placeholder="C2B transaction reference"]'),
  ).not.toBeNull();
  await act(async () => button("Attach C2B").click());
  expect(p.onAttachC2b).toHaveBeenCalledOnce();
  expect(p.onInitiateStk).not.toHaveBeenCalled();
});
it("sends STK through the existing callback and blocks repeated initiation while busy", async () => {
  const p = await mount();
  await open();
  await act(async () => button("Send payment request").click());
  expect(p.onInitiateStk).toHaveBeenCalledOnce();
  await act(async () =>
    root.render(<ReceivePaymentGateway {...p} busy="stk" />),
  );
  expect(button("Send payment request")).toBeUndefined();
  expect(
    host.querySelector<HTMLButtonElement>(
      '[aria-label="Close gateway payment"]',
    )?.disabled,
  ).toBe(true);
});
it("locks a pending amount and dismissal but retains status checking and cancellation", async () => {
  const p = await mount({
    gatewayLink: {
      name: "GPL-1",
      status: "Pending",
      amount: 58,
    } as GatewayPaymentLinkDTO,
  });
  await act(async () => button("Check payment").click());
  expect(
    host.querySelector<HTMLInputElement>(
      '[aria-label="Gateway payment amount"]',
    )?.disabled,
  ).toBe(true);
  await act(async () =>
    host
      .querySelector('[role="dialog"]')!
      .dispatchEvent(
        new KeyboardEvent("keydown", { key: "Escape", bubbles: true }),
      ),
  );
  expect(host.querySelector('[role="dialog"]')).not.toBeNull();
  await act(async () => button("Check status").click());
  expect(p.onCheckStatus).toHaveBeenCalledOnce();
  await act(async () => button("Cancel payment").click());
  expect(p.onCancel).toHaveBeenCalledOnce();
});
it("shows verification without claiming that a Payment Entry was submitted", async () => {
  await mount({
    gatewayLink: {
      name: "GPL-1",
      status: "Paid",
      amount: 58,
      transaction_reference: "TXN-1",
    } as GatewayPaymentLinkDTO,
  });
  await act(async () => button("View verification").click());
  expect(host.textContent).toContain("Payment verified");
  expect(host.textContent).not.toContain("submitted successfully");
  expect(button("Send payment request")).toBeUndefined();
  expect(button("Attach C2B")).toBeUndefined();
  await act(async () => button("Back to payment").click());
  expect(host.querySelector('[role="dialog"]')).toBeNull();
});
