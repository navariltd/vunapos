// @vitest-environment jsdom
import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, expect, it, vi } from "vitest";
import { InvoiceDocumentView } from "../components/InvoiceDocumentView";
import type { Details } from "../components/InvoiceDetailsPage";
import { navigateToCustomerPayment } from "../../../lib/stores/navigationStore";

vi.mock("../../../lib/stores/navigationStore", () => ({
  navigateToCustomer: vi.fn(),
  navigateToCustomerPayment: vi.fn(),
  navigateToPosPage: vi.fn(),
}));
Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
const details: Details = {
  doctype: "Sales Invoice",
  name: "ACC-SINV-2026-00296",
  docstatus: 1,
  status: "Unpaid",
  is_return: false,
  customer: "CUSTOMER",
  customer_name: "Long customer name",
  currency: "KES",
  posting_date: "2026-12-16",
  posting_time: "09:00:00",
  cashier: "Cashier",
  pos_profile: "Depot",
  opening_entry: "POS-OPE-1",
  items: [
    {
      row_name: "row",
      item_code: "ITEM",
      item_name: "Tracked item",
      qty: 2,
      uom: "Carton",
      rate: 50,
      amount: 100,
      serial_allocations: [{ serial_no: "SERIAL-1" }],
      batch_allocations: [{ batch_no: "BATCH-1", qty: 2 }],
      discount_percentage: 5,
    },
  ],
  totals: {
    grand_total: 100,
    net_total: 90,
    paid_amount: 25,
    outstanding_amount: 75,
  },
  taxes: [{ description: "VAT", tax_amount: 10 }],
  payment_entries: [
    {
      name: "PAY-1",
      posting_date: "2026-12-16",
      received_amount: 25,
      allocated_amount: 25,
      unallocated_amount: 0,
      docstatus: 1,
    },
  ],
  returns: [],
};
let root: ReturnType<typeof createRoot>;
let host: HTMLDivElement;
async function mount(
  overrides: Partial<React.ComponentProps<typeof InvoiceDocumentView>> = {},
) {
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
  const props = {
    details,
    print: vi.fn(),
    printing: false,
    allowReturn: true,
    returnDisabled: false,
    onReturn: vi.fn(),
    onStartSale: vi.fn(),
    workflow: null,
    ...overrides,
  };
  await act(async () => root.render(<InvoiceDocumentView {...props} />));
  return props;
}
afterEach(async () => {
  await act(async () => root?.unmount());
  host?.remove();
  vi.clearAllMocks();
  window.history.replaceState(null, "", "/");
});
const footer = () => host.querySelector("footer")!;
it("prioritizes an eligible outstanding payment and preserves print and return actions", async () => {
  const props = await mount();
  const buttons = Array.from(footer().querySelectorAll("button"));
  expect(buttons.map((b) => b.textContent?.trim())).toEqual([
    "Return items",
    "Print receipt",
    "Receive payment",
  ]);
  await act(async () => buttons[2].click());
  expect(navigateToCustomerPayment).toHaveBeenCalledWith(
    "CUSTOMER",
    details.name,
  );
  await act(async () => buttons[0].click());
  expect(props.onReturn).toHaveBeenCalledOnce();
  expect(host.textContent).toContain("16/12/2026");
  expect(host.textContent).toContain("Linked Payment Entries");
});
it("uses print when payment is unavailable and disables it during printing", async () => {
  await mount({ allowPayments: false, printing: true, allowReturn: false });
  const action = footer().querySelector("button")!;
  expect(action.textContent).toContain("Printing");
  expect(action.disabled).toBe(true);
  expect(footer().textContent).not.toContain("Receive payment");
  expect(footer().textContent).not.toContain("Return items");
});
it("keeps tracking details and audit metadata accessible through disclosure", async () => {
  await mount();
  const tracking = Array.from(host.querySelectorAll("details")).find((d) =>
    d.textContent?.includes("SERIAL-1"),
  )!;
  expect(tracking.open).toBe(false);
  expect(tracking.textContent).toContain("BATCH-1");
  expect(tracking.textContent).toContain("Discount · 5%");
  const audit = Array.from(host.querySelectorAll("details")).find((d) =>
    d.querySelector("summary")?.textContent?.startsWith("POS audit"),
  )!;
  expect(audit.open).toBe(false);
  expect(audit.textContent).toContain("POS-OPE-1");
});
it("keeps customer and desk actions in dismissible overflow", async () => {
  await mount();
  const more = host.querySelector<HTMLButtonElement>(
    '[aria-label="More invoice actions"]',
  )!;
  await act(async () => more.click());
  expect(more.getAttribute("aria-expanded")).toBe("true");
  expect(
    host.querySelector('[aria-label="Invoice actions"]')?.textContent,
  ).toContain("View customer");
  await act(async () =>
    document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape" })),
  );
  expect(more.getAttribute("aria-expanded")).toBe("false");
  expect(document.activeElement).toBe(more);
});
it("respects draft edit restrictions", async () => {
  await mount({
    details: {
      ...details,
      docstatus: 0,
      status: "Draft",
      can_edit: false,
      totals: { grand_total: 100 },
    },
    onEdit: vi.fn(),
    allowReturn: false,
  });
  expect(footer().textContent).not.toContain("Resume sale");
});
it("opens linked payments inside POS and returns without remounting invoice details", async () => {
  await mount();
  const disclosure = host.querySelector<HTMLDetailsElement>("details")!;
  disclosure.open = true;
  const link = host.querySelector<HTMLAnchorElement>(
    'a[href="#payment-entry=PAY-1"]',
  )!;
  expect(link.target).toBe("");
  await act(async () => link.click());
  expect(window.location.hash).toBe("#payment-entry=PAY-1");
  const payment = host.querySelector('[aria-label="Linked Payment Entry"]')!;
  expect(payment.querySelector("h1")?.textContent).toBe("PAY-1");
  expect(payment.textContent).toContain("Applied to this invoice");
  expect(payment.textContent).toContain("Unallocated");
  expect(payment.querySelector("a")?.getAttribute("href")).toBe(
    "/app/payment-entry/PAY-1",
  );
  await act(async () => {
    host
      .querySelector<HTMLButtonElement>('[aria-label="Back to invoice"]')!
      .click();
    await vi.waitFor(() => expect(window.location.hash).toBe(""));
  });
  expect(host.querySelector('[aria-label="Linked Payment Entry"]')).toBeNull();
  expect(host.querySelector("details")).toBe(disclosure);
  expect(disclosure.open).toBe(true);
});
it("does not expose payments outside the server-authorized invoice links", async () => {
  window.history.replaceState(null, "", "#payment-entry=NOT-PERMITTED");
  await mount();
  const payment = host.querySelector('[aria-label="Linked Payment Entry"]')!;
  expect(payment.textContent).toContain("Payment unavailable");
  expect(payment.querySelector('a[href*="payment-entry"]')).toBeNull();
  await act(async () =>
    host
      .querySelector<HTMLButtonElement>('[aria-label="Back to invoice"]')!
      .click(),
  );
  expect(window.location.hash).toBe("");
});

it("uses the shared order view without invoice payment or return actions", async () => {
  const props = await mount({
    details: {
      ...details,
      doctype: "Sales Order",
      name: "SAL-ORD-1",
      status: "To Deliver and Bill",
    },
  });
  expect(host.textContent).toContain("Advance paid");
  expect(host.textContent).not.toContain("Outstanding");
  expect(host.textContent).not.toContain("Returns and credit notes");
  expect(footer().textContent).not.toContain("Receive payment");
  expect(footer().textContent).not.toContain("Return items");
  await act(async () =>
    footer().querySelector<HTMLButtonElement>("button")!.click(),
  );
  expect(props.print).toHaveBeenCalledOnce();
  await act(async () =>
    host
      .querySelector<HTMLAnchorElement>('a[href="#payment-entry=PAY-1"]')!
      .click(),
  );
  expect(
    host.querySelector('[aria-label="Linked Payment Entry"]')?.textContent,
  ).toContain("Applied to this order");
  expect(host.querySelector('[aria-label="Back to order"]')).not.toBeNull();
});
it("retains draft order edit, checkout and workflow actions", async () => {
  const props = await mount({
    details: {
      ...details,
      doctype: "Sales Order",
      docstatus: 0,
      can_edit: true,
      workflow_enabled: true,
      workflow_state: "Pending approval",
    },
    onEdit: vi.fn(),
    onCheckout: vi.fn(),
    workflow: <button>Approve</button>,
  });
  expect(host.textContent).toContain("Pending approval");
  expect(footer().textContent).toContain("Approve");
  const buttons = Array.from(footer().querySelectorAll("button"));
  await act(async () =>
    buttons
      .find((button) => button.textContent?.trim() === "Checkout")!
      .click(),
  );
  expect(props.onCheckout).toHaveBeenCalledOnce();
  await act(async () =>
    buttons.find((button) => button.textContent?.includes("Edit"))!.click(),
  );
  expect(props.onEdit).toHaveBeenCalledOnce();
});
