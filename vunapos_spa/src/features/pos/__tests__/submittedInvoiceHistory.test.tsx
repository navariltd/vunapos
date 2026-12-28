// @vitest-environment jsdom
import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { SubmittedInvoiceHistory } from "../components/SubmittedInvoiceHistory";
import type { History } from "../components/InvoicesPage";

const open = vi.hoisted(() => vi.fn());
vi.mock("../../../lib/stores/navigationStore", () => ({
  navigateToInvoice: open,
}));
const history: History = {
  invoices: [
    {
      name: "SINV-1",
      doctype: "Sales Invoice",
      posting_date: "2026-12-16",
      posting_time: "09:00:00",
      customer: "CUST-1",
      customer_name: "Example customer",
      grand_total: 635,
      paid_amount: 635,
      outstanding_amount: 0,
      total_qty: 1,
      docstatus: 1,
      status: "Paid",
      is_return: false,
      payments: [],
      vunapos_session_cashier: "Hidden cashier",
    },
  ],
  has_more: true,
  summary: {
    invoice_count: 100,
    gross_sales: 63500,
    returns_count: 0,
    returns: 0,
    net_sales: 63500,
    outstanding: 100,
    credit_sales: 100,
    credit_outstanding: 100,
  },
};
describe("submitted history", () => {
  let container: HTMLDivElement;
  let root: ReturnType<typeof createRoot>;
  const update = vi.fn();
  const page = vi.fn();
  let intersect: (entries: { isIntersecting: boolean }[]) => void;
  beforeEach(async () => {
    vi.clearAllMocks();
    Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
    vi.stubGlobal("IntersectionObserver", class {
      constructor(callback: typeof intersect) { intersect = callback; }
      observe() {} disconnect() {}
    });
    window.matchMedia = vi
      .fn()
      .mockReturnValue({
        matches: true,
        addEventListener: vi.fn(),
        removeEventListener: vi.fn(),
      });
    HTMLDialogElement.prototype.close = function () {
      this.removeAttribute("open");
    };
    HTMLDialogElement.prototype.show = function () {
      this.setAttribute("open", "");
      this.dataset.presentation = "popover";
    };
    HTMLDialogElement.prototype.showModal = function () {
      this.setAttribute("open", "");
    };
    container = document.createElement("div");
    document.body.append(container);
    root = createRoot(container);
    await act(async () =>
      root.render(
        <SubmittedInvoiceHistory
          filters={{
            invoice: "",
            customer: "",
            from_date: "",
            to_date: "",
            status: "",
            payment_mode: "",
            sale_type: "",
            current_shift: "1",
          }}
          update={update}
          clearFilters={vi.fn()}
          paymentModes={[{ mode_of_payment: "Cash" }]}
          currentShiftAvailable
          history={history}
          error=""
          loading={false}
          currency="KES"
          start={0}
          setStart={page}
        />,
      ),
    );
  });
  afterEach(async () => {
    await act(async () => root.unmount());
    container.remove();
  });
  async function click(selector: string) {
    await act(async () =>
      (container.querySelector(selector) as HTMLElement).click(),
    );
  }
  it("uses server summary rather than loaded rows and hides audit columns", async () => {
    expect(container.textContent).toContain("100 invoices");
    expect(container.textContent).toContain("16/12/2026");
    expect(container.textContent).toContain("16/12/2026 · 09:00");
    expect(container.textContent).not.toContain("December");
    expect(container.textContent).not.toContain("Hidden cashier");
    await click('tr[tabindex="0"]');
    expect(open).toHaveBeenCalledWith("SINV-1", "Sales Invoice");
    await click('[aria-label="View sales summary"]');
    expect(container.querySelector("dialog")?.textContent).toContain(
      "Credit outstanding",
    );
  });
  it("requests another page only when the end of the list approaches", async () => {
    expect(page).not.toHaveBeenCalled();
    expect(container.textContent).not.toContain("Previous");
    expect(container.textContent).not.toContain("Next");
    await act(async () => intersect([{ isIntersecting: false }]));
    expect(page).not.toHaveBeenCalled();
    await act(async () => intersect([{ isIntersecting: true }]));
    expect(page).toHaveBeenCalledWith(50);
  });
  it("keeps all secondary filters available and supports dismissal", async () => {
    await click('[aria-label="Filters (1)"]');
    expect(container.querySelector("dialog")?.dataset.presentation).toBe(
      "popover",
    );
    expect(container.querySelector("dialog")?.textContent).toContain(
      "Payment mode",
    );
    const select = container.querySelector("select")!;
    await act(async () => {
      select.value = "Paid";
      select.dispatchEvent(new Event("change", { bubbles: true }));
    });
    expect(update).not.toHaveBeenCalled();
    await act(async () => [...container.querySelectorAll("button")].find(button => button.textContent === "Apply")!.click());
    expect(update).toHaveBeenCalledWith("status", "Paid");
    await click('[aria-label="Filters (1)"]');
    await click('[aria-label="Close dialog"]');
    expect(container.querySelector("dialog")).toBeNull();
  });
  it("discards draft filters when dismissed", async () => {
    await click('[aria-label="Filters (1)"]');
    const select = container.querySelector("select")!;
    await act(async () => { select.value = "Paid"; select.dispatchEvent(new Event("change", { bubbles: true })); });
    await click('[aria-label="Close dialog"]');
    expect(update).not.toHaveBeenCalled();
    await click('[aria-label="Filters (1)"]');
    expect(container.querySelector("select")!.value).toBe("");
  });
  it("dismisses the desktop popover on outside tap and Escape", async () => {
    await click('[aria-label="Filters (1)"]');
    await act(async () =>
      document.body.dispatchEvent(new Event("pointerdown", { bubbles: true })),
    );
    expect(container.querySelector("dialog")).toBeNull();
    await click('[aria-label="Filters (1)"]');
    await act(async () =>
      document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape" })),
    );
    expect(container.querySelector("dialog")).toBeNull();
  });
  it.each(["Order", "Draft Order", "Draft Invoice"] as const)("reuses the compact layout for %s with applicable controls", async documentType => {
    const edit = vi.fn();
    await act(async () => root.render(<SubmittedInvoiceHistory key={documentType}
      documentType={documentType} filters={{ invoice: "", customer: "", from_date: "", to_date: "", status: "", payment_mode: "", sale_type: "", current_shift: "0" }}
      update={update} clearFilters={vi.fn()} paymentModes={[]} currentShiftAvailable={false}
      history={history} error="" loading={false} start={0} setStart={page}
      renderActions={documentType === "Draft Invoice" ? () => <button onClick={edit}>Edit draft</button> : undefined}/>));
    expect(container.textContent).toContain(documentType.includes("Order") ? "100 orders" : "100 invoices");
    expect(Boolean(container.querySelector('[aria-label="View sales summary"]'))).toBe(documentType === "Order");
    if (documentType === "Draft Invoice") {
      await click("tbody button");
      expect(edit).toHaveBeenCalledOnce();
      expect(open).not.toHaveBeenCalled();
    }
    await click('[aria-label="Filters"]');
    expect(container.querySelector("dialog")?.textContent).not.toContain("Sale type");
    if (documentType.startsWith("Draft")) expect(container.querySelector("dialog")?.textContent).not.toContain("Payment mode");
  });
});
