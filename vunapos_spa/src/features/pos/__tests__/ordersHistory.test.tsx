// @vitest-environment jsdom
import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { InvoicesPage, type History } from "../components/InvoicesPage";

const api = vi.hoisted(() => ({ history: vi.fn(), open: vi.fn() }));
vi.mock("frappe-react-sdk", () => ({ useFrappeGetCall: api.history }));
vi.mock("../../../lib/stores/navigationStore", () => ({ navigateToInvoice: api.open }));

const history: History = {
  invoices: [0, 1, 2].map(docstatus => ({
    name: `ORDER-${docstatus}`, doctype: "Sales Order", docstatus,
    posting_date: "2027-01-02", customer: "Customer", customer_name: "Example customer",
    grand_total: 100, paid_amount: 0, outstanding_amount: 100, total_qty: 1,
    status: ["Draft", "To Deliver and Bill", "Cancelled"][docstatus], is_return: false, payments: [],
  })),
  has_more: true,
  summary: { invoice_count: 3, returns_count: 0, gross_sales: 100, returns: 0,
    net_sales: 100, outstanding: 100, credit_sales: 0, credit_outstanding: 0 },
};

describe("unified Sales Orders", () => {
  let host: HTMLDivElement;
  let root: ReturnType<typeof createRoot>;
  let intersect: (entries: { isIntersecting: boolean }[]) => void;
  beforeEach(() => {
    vi.clearAllMocks();
    localStorage.clear();
    localStorage.setItem("vunapos.invoices-tab", "orders");
    Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
    vi.stubGlobal("IntersectionObserver", class {
      constructor(callback: typeof intersect) { intersect = callback; }
      observe() {} disconnect() {}
    });
    window.matchMedia = vi.fn().mockReturnValue({ matches: true, addEventListener: vi.fn(), removeEventListener: vi.fn() });
    HTMLDialogElement.prototype.close = function () { this.removeAttribute("open"); };
    HTMLDialogElement.prototype.show = function () { this.setAttribute("open", ""); };
    HTMLDialogElement.prototype.showModal = HTMLDialogElement.prototype.show;
    api.history.mockReturnValue({ data: { ok: true, data: history }, isLoading: false, mutate: vi.fn() });
    host = document.createElement("div");
    document.body.append(host);
    root = createRoot(host);
  });
  afterEach(async () => {
    await act(async () => root.unmount());
    host.remove();
    localStorage.clear();
    vi.unstubAllGlobals();
  });
  const render = async () => {
    await act(async () => root.render(<InvoicesPage posProfile="Till" paymentModes={[]} heldLoading={false}
      currentShiftAvailable={false} onBack={vi.fn()} />));
  };
  const click = async (button: HTMLButtonElement) => {
    await act(async () => button.click());
  };

  it("shows one Sales Orders tab with mixed authoritative statuses", async () => {
    await render();
    const tabs = [...host.querySelectorAll('[role="tab"]')].map(node => node.textContent?.trim());
    expect(tabs).toEqual(["Sales Invoices", "Draft Invoices", "Sales Orders", "Checkout Queue"]);
    expect(api.history.mock.lastCall?.[1]).toMatchObject({ document_type: "All Orders", current_shift: "0" });
    expect(api.history.mock.lastCall?.[2]).toContain("All Orders");
    for (const status of ["Draft", "To Deliver and Bill", "Cancelled"]) expect(host.textContent).toContain(status);
    expect(host.textContent).toContain("Submitted total");
    for (const state of [0, 1, 2]) {
      await click(host.querySelector<HTMLButtonElement>(`[aria-label="Open ORDER-${state}"]`)!);
      expect(api.open).toHaveBeenLastCalledWith(`ORDER-${state}`, "Sales Order");
    }
  });

  it("migrates a saved Draft Orders tab and retains its search and dates", async () => {
    localStorage.setItem("vunapos.invoices-tab", "draft-orders");
    localStorage.setItem("vunapos.invoices-filters", JSON.stringify({ search: "Example", from_date: "2027-01-01", current_shift: "0" }));
    await render();
    expect(host.querySelector('[role="tab"][aria-selected="true"]')?.textContent).toBe("Sales Orders");
    expect(api.history.mock.lastCall?.[1]).toMatchObject({ document_type: "All Orders", status: "Draft", search: "Example", from_date: "2027-01-01" });
    expect(localStorage.getItem("vunapos.invoices-tab")).toBe("orders");
    expect(host.querySelector('[aria-label="View sales summary"]')).toBeNull();
    await click(host.querySelector<HTMLButtonElement>('[role="tab"][aria-selected="true"]')!);
    expect(api.history.mock.lastCall?.[1]).toMatchObject({ status: "Draft", search: "Example" });
  });

  it.each(["Draft", "Submitted", "Cancelled"])("applies the %s filter without another tab", async status => {
    await render();
    await click(host.querySelector<HTMLButtonElement>('[aria-haspopup="dialog"][aria-label^="Filters"]')!);
    const select = [...host.querySelectorAll("select")].find(node => [...node.options].some(option => option.value === "Submitted"))!;
    expect([...select.options].map(option => option.value)).toEqual(expect.arrayContaining(["Draft", "Submitted", "Cancelled", "To Deliver and Bill"]));
    await act(async () => { select.value = status; select.dispatchEvent(new Event("change", { bubbles: true })); });
    const apply = [...host.querySelectorAll("button")].find(node => node.textContent?.trim() === "Apply")!;
    await click(apply);
    expect(api.history.mock.lastCall?.[1]).toMatchObject({ document_type: "All Orders", status, start: 0 });
    expect(host.querySelector('[role="tab"][aria-selected="true"]')?.textContent).toBe("Sales Orders");
  });

  it("loads additional records through the same combined query", async () => {
    await render();
    await act(async () => intersect([{ isIntersecting: true }]));
    expect(api.history.mock.lastCall?.[1]).toMatchObject({ document_type: "All Orders", start: 50 });
    expect(api.history.mock.calls.every(call => call[1].document_type === "All Orders")).toBe(true);
  });
});
