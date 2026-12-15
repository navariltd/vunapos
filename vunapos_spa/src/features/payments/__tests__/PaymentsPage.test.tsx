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

vi.mock("frappe-react-sdk", () => ({
  useFrappeGetCall: (method: string) => method.endsWith("get_reconciliation_candidates")
    ? { data: { message: { ok: true, data: {
      payments: ["PAY-001", "PAY-002"].map(name => ({ name, amount: 10 })),
      invoices: [{ name: "INV-001", outstanding_amount: 20 }],
    } } } } : {},
  useFrappePostCall: () => ({
    call: vi.fn(),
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
    window.localStorage.clear();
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

  it("opens search from the selected customer and resets selections only after switching", () => {
    window.localStorage.setItem(STORAGE_KEY, "reconcile");
    renderPage();
    const open = () => act(() => container.querySelector<HTMLButtonElement>('[aria-label="Select customer"]')!.click());
    const pick = (name: string) => act(() => Array.from(container.querySelectorAll("button")).find(
      button => button.querySelector("span")?.textContent === name && !button.hasAttribute("aria-label")
    )!.click());
    open();
    pick("ABC Corps");
    const bulk = () => Array.from(container.querySelectorAll("label")).find(label =>
      label.textContent?.includes("Select all payments"))!.querySelector("input")!;
    act(() => bulk().click());
    open();
    expect(bulk().checked).toBe(true);
    pick("XYZ Stores");
    expect(bulk().checked).toBe(false);
    expect(container.querySelector('[aria-label="Select customer"]')?.textContent).toContain("XYZ Stores");
  });

  it("selects both payments for one invoice and clears only matching payments when filtered", () => {
    window.localStorage.setItem(STORAGE_KEY, "reconcile");
    renderPage();
    const checkbox = (label: string) => [...container.querySelectorAll("label")]
      .find(el => el.textContent?.includes(label))!.querySelector("input")!;
    act(() => checkbox("Select all payments").click());
    act(() => checkbox("INV-001").click());
    expect(checkbox("PAY-001").checked && checkbox("PAY-002").checked).toBe(true);
    expect(checkbox("Select all invoices").checked).toBe(true);
    const search = container.querySelector<HTMLInputElement>('[aria-label="Search by payment number"]')!;
    function filter(value: string) {
      act(() => {
        Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(search, value);
        search.dispatchEvent(new Event("input", { bubbles: true }));
      });
    }
    filter("pay-002");
    act(() => checkbox("Select all matching payments").click());
    filter("");
    expect(checkbox("PAY-001").checked).toBe(true);
    expect(checkbox("PAY-002").checked).toBe(false);
    expect(checkbox("Select all payments").indeterminate).toBe(true);
    expect(checkbox("INV-001").checked).toBe(true);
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
