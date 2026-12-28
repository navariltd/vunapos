// @vitest-environment jsdom

import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import {
  afterEach,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from "vitest";
import { PaymentsPage } from "../PaymentsPage";

const postCall = vi.hoisted(() => vi.fn());
const historyFixture = vi.hoisted(() => ({ payments: [] as Record<string, unknown>[] }));

vi.mock("frappe-react-sdk", () => ({
  useFrappeGetCall: (method: string) => method.endsWith("get_reconciliation_candidates")
    ? { data: { message: { ok: true, data: {
      payments: ["PAY-001", "PAY-002"].map((name, index) => ({ name, amount: 10, posting_date: `2026-09-${11 + index}`, reference_no: index === 1 ? "CHEQUE-42" : null })),
      invoices: [{ name: "INV-001", outstanding_amount: 20 }],
    } } } } : method.endsWith("get_payment_history") ? { data: { message: { ok: true, data: historyFixture } } } : {},
  useFrappePostCall: () => ({
    call: postCall,
    loading: false,
  }),
}));

vi.mock("../../pos/hooks/useCustomerSearch", () => ({
  useCustomerSearch: () => ({
    customers: [
      { customer: "ABC", customer_name: "ABC Corps" },
      { customer: "XYZ", customer_name: "XYZ Stores" },
    ],
    loading: false,
  }),
}));

vi.mock("../../pos/hooks/useGatewayPaymentRealtime", () => ({
  useGatewayPaymentRealtime: vi.fn(),
}));

const STORAGE_KEY = "vunapos.payments-tab";

describe("PaymentsPage tab selection", () => {
  let container: HTMLDivElement;
  let root: Root;

  beforeEach(() => {
    vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
    vi.stubGlobal("matchMedia", () => ({ matches: true, addEventListener: vi.fn(), removeEventListener: vi.fn() }));
    HTMLDialogElement.prototype.show = function () { this.open = true; };
    HTMLDialogElement.prototype.showModal = function () { this.open = true; };
    HTMLDialogElement.prototype.close = function () { this.open = false; };
    window.localStorage.clear();
    postCall.mockReset();
    historyFixture.payments = [];
    container = document.createElement("div");
    document.body.appendChild(container);
    root = createRoot(container);
  });

  afterEach(() => {
    act(() => root.unmount());
    container.remove();
    window.localStorage.clear();
    vi.unstubAllGlobals();
  });

  function renderPage(allowHistory = true) {
    act(() => {
      root.render(
        <PaymentsPage
          allowReceive
          allowReconciliation
          allowHistory={allowHistory}
          paymentModes={[]}
          isOnline={true}
        />,
      );
    });
  }

  function getTab(name: string) {
    return Array.from(
      container.querySelectorAll("button"),
    ).find((button) => button.textContent?.trim() === name);
  }

  it("links allocated invoices inside VunaPOS and retains explicit Desk access", () => {
    window.localStorage.setItem(STORAGE_KEY, "history");
    historyFixture.payments = [{
      name: "PAY-001", customer: "ABC", posting_date: "2026-12-16", status: "Submitted",
      received_amount: 10, allocated_amount: 10, unallocated_amount: 0,
      references: [{ reference_doctype: "Sales Invoice", reference_name: "SINV-001", allocated_amount: 10 }],
    }];
    renderPage();
    act(() => [...container.querySelectorAll("button")].find(button => button.textContent?.includes("PAY-001"))!.click());
    const allocation = [...document.querySelectorAll("a")].find(link => link.textContent?.includes("SINV-001"))!;
    expect(allocation.getAttribute("href")).toBe("/vunapos/invoices/SINV-001");
    expect(allocation.target).not.toBe("_blank");
    expect([...document.querySelectorAll("a")].find(link => link.textContent === "Open in Desk")?.getAttribute("href")).toBe("/app/payment-entry/PAY-001");
  });

  it("uses a compact numeric currency input for the amount to receive", () => {
    renderPage();
    const amount = container.querySelector<HTMLInputElement>('[aria-label="Amount to receive"]')!;
    expect(amount.type).toBe("number");
    expect(amount.inputMode).toBe("decimal");
    expect(amount.placeholder).toBe("0.00");
    expect(amount.min).toBe("0");
    expect(amount.step).toBe("0.01");
    expect(amount.className).toContain("text-right");
    expect(amount.closest("label")?.className).toContain("h-11");
  });
  it("identifies missing bank reference fields without sending a payment", async () => {
    vi.stubGlobal("requestAnimationFrame", (callback: FrameRequestCallback) => { callback(0); return 1; });
    act(() => root.render(<PaymentsPage allowReceive allowReconciliation={false} allowHistory={false}
      paymentModes={[{ mode_of_payment: "Bank", requires_reference: true }]} isOnline />));
    act(() => container.querySelector<HTMLInputElement>('[aria-label="Select customer"]')!.click());
    act(() => container.querySelector<HTMLButtonElement>('[role="option"]')!.click());
    const receive = container.querySelector<HTMLButtonElement>('[data-testid="receive-payment-footer"] button')!;
    await act(() => receive.click());
    expect(container.querySelector('[aria-label="Amount to receive"]')?.getAttribute("aria-invalid")).toBe("true");
    expect(container.textContent).toContain("Enter the payment reference number.");
    expect(postCall).not.toHaveBeenCalled();
  });

  it("keeps reconciliation navigation visible and customer controls shrinkable", () => {
    window.localStorage.setItem(STORAGE_KEY, "reconcile");
    renderPage();
    const tabs = container.querySelector('[aria-label="Payments tabs"]')!;
    expect(tabs.className).toContain("sticky top-0");
    const customer = container.querySelector('[aria-label="Select customer"]')!;
    expect(customer.closest("fieldset")?.className).toContain("min-w-0");
    const sections = [...container.querySelectorAll('button[aria-expanded]')].filter(button => button.textContent?.includes("selected"));
    expect(sections).toHaveLength(2);
    expect(container.textContent?.match(/0 selected/g)).toHaveLength(2);
    act(() => (sections[0] as HTMLButtonElement).click());
    expect(sections[0].getAttribute("aria-expanded")).toBe("false");
    act(() => (sections[0] as HTMLButtonElement).click());
    expect(sections[0].getAttribute("aria-expanded")).toBe("true");
  });

  it("keeps the Receive action outside scrolling payment details", () => {
    renderPage();
    const content = container.querySelector('[data-testid="payments-scroll-content"]')!;
    const footer = container.querySelector('[data-testid="receive-payment-footer"]')!;
    expect(content.contains(footer)).toBe(false);
    expect(footer.querySelector("button")?.textContent).toBe("Receive");
    expect(footer.className).toContain("shrink-0");
    expect(footer.querySelector("button")?.disabled).toBe(true);
  });

  it("offers Customer and Invoice destinations and requires an invoice for Invoice payments", () => {
    renderPage();
    act(() => container.querySelector<HTMLInputElement>('[aria-label="Select customer"]')!.click());
    act(() => container.querySelector<HTMLButtonElement>('[role="option"]')!.click());
    const destination = container.querySelector<HTMLSelectElement>('[aria-label="Payment for"]')!;
    expect([...destination.options].map(option => option.text)).toEqual(["Customer", "Invoice"]);
    expect(container.querySelector('[aria-label="Invoice"]')).toBeNull();
    act(() => { destination.value = "invoice"; destination.dispatchEvent(new Event("change", { bubbles: true })); });
    expect(container.querySelector('[aria-label="Invoice"]')).not.toBeNull();
    expect(container.querySelector<HTMLButtonElement>('[data-testid="receive-payment-footer"] button')!.disabled).toBe(true);
    act(() => { destination.value = "customer"; destination.dispatchEvent(new Event("change", { bubbles: true })); });
    expect(container.querySelector('[aria-label="Invoice"]')).toBeNull();
  });

  it("opens search from the selected customer and resets selections only after switching", () => {
    window.localStorage.setItem(STORAGE_KEY, "reconcile");
    renderPage();
    const open = () => act(() => container.querySelector<HTMLButtonElement>('[aria-label="Select customer"]')!.click());
    const pick = (name: string) => act(() => Array.from(container.querySelectorAll("button")).find(
      button => button.querySelector("span")?.textContent === name && !button.hasAttribute("aria-label")
    )!.click());
    open();
    pick("ABC Corps");
    const bulk = () => container.querySelector<HTMLInputElement>('[aria-label="Select all payments"]')!;
    expect(bulk().closest("label")?.textContent?.trim()).toBe("Select");
    expect(bulk().classList.contains("accent-primary")).toBe(true);
    expect([...container.querySelectorAll('input[type="checkbox"]')].every(input => input.classList.contains("accent-primary"))).toBe(true);
    act(() => bulk().click());
    open();
    expect(bulk().checked).toBe(true);
    pick("XYZ Stores");
    expect(bulk().checked).toBe(false);
    expect(container.querySelector<HTMLInputElement>('[aria-label="Select customer"]')?.value).toBe("XYZ Stores");
  });

  it("selects both payments for one invoice and clears only matching payments when filtered", () => {
    window.localStorage.setItem(STORAGE_KEY, "reconcile");
    renderPage();
    const checkbox = (label: string) => [...container.querySelectorAll("label")]
      .find(el => el.textContent?.includes(label) || el.querySelector("input")?.getAttribute("aria-label") === label)!.querySelector("input")!;
    act(() => checkbox("Select all payments").click());
    act(() => checkbox("INV-001").click());
    expect(checkbox("PAY-001").checked && checkbox("PAY-002").checked).toBe(true);
    expect(checkbox("Select all invoices").checked).toBe(true);
    act(() => container.querySelector<HTMLButtonElement>('[aria-label="Filter payments"]')!.click());
    function filter(value: string) {
      if (!container.querySelector('[aria-label="Search by payment number"]')) act(() => container.querySelector<HTMLButtonElement>('[aria-label="Filter payments"]')!.click());
      const search = container.querySelector<HTMLInputElement>('[aria-label="Search by payment number"]')!;
      act(() => {
        Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(search, value);
        search.dispatchEvent(new Event("input", { bubbles: true }));
      });
      act(() => getTab("Apply")!.click());
    }
    expect(container.textContent).toContain("Reference/cheque no.");
    filter("cheque-42");
    expect(container.textContent).not.toContain("PAY-001");
    expect(container.textContent).toContain("PAY-002");
    expect(container.textContent).toContain("Ref: CHEQUE-42");
    act(() => checkbox("Select all matching payments").click());
    filter("");
    expect(checkbox("PAY-001").checked).toBe(true);
    expect(checkbox("PAY-002").checked).toBe(false);
    expect(checkbox("Select all payments").indeterminate).toBe(true);
    expect(checkbox("INV-001").checked).toBe(true);
    filter("pay-001");
    expect(container.textContent).toContain("PAY-001");
    expect(container.textContent).not.toContain("PAY-002");
  });

  it("filters inclusive dates independently and preserves hidden selections", () => {
    window.localStorage.setItem(STORAGE_KEY, "reconcile");
    renderPage();
    act(() => container.querySelector<HTMLInputElement>('[aria-label="Select all payments"]')!.click());
    act(() => container.querySelector<HTMLButtonElement>('[aria-label="Filter payments"]')!.click());
    function date(label: string, value: string) {
      const input = container.querySelector<HTMLInputElement>(`[aria-label="${label}"]`)!;
      act(() => {
        Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(input, value);
        input.dispatchEvent(new Event("input", { bubbles: true }));
      });
    }
    date("From date for payments", "2026-09-12");
    date("To date for payments", "2026-09-12");
    expect(container.textContent).toContain("PAY-001");
    act(() => getTab("Apply")!.click());
    expect(container.textContent).not.toContain("PAY-001");
    expect(container.textContent).toContain("PAY-002");
    expect(container.textContent).toContain("INV-001");
    act(() => container.querySelector<HTMLInputElement>('[aria-label="Select all matching payments"]')!.click());
    act(() => container.querySelector<HTMLButtonElement>('[aria-label="Filter payments"]')!.click());
    date("From date for payments", "2026-09-13");
    expect(container.querySelector('[role="alert"]')?.textContent).toContain("From date");
    act(() => getTab("Clear")!.click());
    act(() => getTab("Apply")!.click());
    const payment = (name: string) => [...container.querySelectorAll("label")].find(el => el.textContent?.includes(name))!.querySelector("input")!;
    expect(payment("PAY-001").checked).toBe(true);
    expect(payment("PAY-002").checked).toBe(false);
    act(() => container.querySelector<HTMLButtonElement>('[aria-label="Filter payments"]')!.click());
    expect(container.textContent).not.toContain("Selected only");
    expect(container.textContent).toContain("PAY-001");
    expect(container.textContent).toContain("PAY-002");
  });

  it("discards dismissed filter edits and keeps Clear pending until Apply", () => {
    window.localStorage.setItem(STORAGE_KEY, "reconcile");
    renderPage();
    const open = () => act(() => container.querySelector<HTMLButtonElement>('[aria-label="Filter payments"]')!.click());
    const type = (value: string) => act(() => {
      const input = container.querySelector<HTMLInputElement>('[aria-label="Search by payment number"]')!;
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(input, value);
      input.dispatchEvent(new Event("input", { bubbles: true }));
    });
    open();
    type("PAY-001");
    expect(container.textContent).toContain("PAY-002");
    act(() => container.querySelector<HTMLButtonElement>('[aria-label="Close dialog"]')!.click());
    open();
    expect(container.querySelector<HTMLInputElement>('[aria-label="Search by payment number"]')!.value).toBe("");
    type("PAY-001");
    act(() => getTab("Apply")!.click());
    expect(container.textContent).not.toContain("PAY-002");
    open();
    act(() => getTab("Clear")!.click());
    expect(container.textContent).not.toContain("PAY-002");
    act(() => getTab("Apply")!.click());
    expect(container.textContent).toContain("PAY-002");
  });

  it.each([true, false])("collapses only successful allocation reviews (success=%s)", async (success) => {
    window.localStorage.setItem(STORAGE_KEY, "reconcile");
    renderPage();
    act(() => container.querySelector<HTMLButtonElement>('[aria-label="Select customer"]')!.click());
    act(() => [...container.querySelectorAll("button")].find(button => button.querySelector("span")?.textContent === "ABC Corps" && !button.hasAttribute("aria-label"))!.click());
    act(() => container.querySelector<HTMLInputElement>('[aria-label="Select all payments"]')!.click());
    act(() => container.querySelector<HTMLInputElement>('[aria-label="Select all invoices"]')!.click());
    if (success) postCall.mockResolvedValue({ message: { ok: true, data: { allocations: [{ payment_entry: "PAY-001", invoice: "INV-001", allocated_amount: 10, outstanding_amount: 20 }] } } });
    else postCall.mockRejectedValue(new Error("Allocation unavailable"));
    await act(async () => getTab("Allocate")!.click());
    for (const name of ["Unallocated payments", "Outstanding invoices"]) {
      expect(container.querySelector(`[aria-label="${name}"]`)?.getAttribute("aria-expanded")).toBe(String(!success));
    }
    expect(postCall).toHaveBeenCalledTimes(1);
    if (success) {
      expect(container.textContent).toContain("Review allocation");
      const table = container.querySelector('[aria-label="Allocation preview"]')!;
      expect([...table.querySelectorAll("th")].map(th => th.textContent?.trim())).toEqual(["Payment", "Invoice", "Allocated"]);
      expect(table.parentElement?.className).toContain("overflow-x-auto");
      expect(table.parentElement?.className).not.toContain("hidden");
      expect(container.querySelector('[aria-label="Change selection"]')?.textContent).toBe("Edit");
      const balances = [...container.querySelectorAll("details")].find(el => el.textContent?.includes("Balance details"))!;
      expect(balances.open).toBe(false);
      act(() => container.querySelector<HTMLButtonElement>('[aria-label="Change selection"]')!.click());
      expect(container.querySelector('[aria-label="Unallocated payments"]')?.getAttribute("aria-expanded")).toBe("true");
      expect(container.querySelector<HTMLInputElement>('[aria-label="Select all payments"]')?.checked).toBe(true);
      expect(container.textContent).not.toContain("Review allocation");
    }
  });

  it("preserves a valid saved tab", () => {
    window.localStorage.setItem(STORAGE_KEY, "history");

    renderPage();

    expect(
      getTab("History")?.classList.contains("border-b-2"),
    ).toBe(true);

    expect(window.localStorage.getItem(STORAGE_KEY))
      .toBe("history");
  });

  it("persists the fallback when permissions change and are restored", () => {
    window.localStorage.setItem(STORAGE_KEY, "history");

    renderPage();

    expect(
      getTab("History")?.classList.contains("border-b-2"),
    ).toBe(true);

    renderPage(false);

    expect(getTab("History")).toBeUndefined();

    expect(
      getTab("Receive")?.classList.contains("border-b-2"),
    ).toBe(true);

    expect(window.localStorage.getItem(STORAGE_KEY))
      .toBe("receive");

    renderPage(true);

    expect(getTab("History")).toBeDefined();

    expect(
      getTab("Receive")?.classList.contains("border-b-2"),
    ).toBe(true);

    expect(
      getTab("History")?.classList.contains("border-b-2"),
    ).toBe(false);

    expect(window.localStorage.getItem(STORAGE_KEY))
      .toBe("receive");
  });
});
