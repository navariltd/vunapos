// @vitest-environment jsdom
import { act } from "react";
import { createRoot } from "react-dom/client";
import { describe, expect, it, vi } from "vitest";
import { ShiftOverview } from "../components/ShiftOverview";
import type { POSClosingPreviewDTO } from "../types";

const preview: POSClosingPreviewDTO = {
  opening_entry: "POS-OPEN-001", pos_profile: "Retail", cashier: "Cashier",
  period_start_date: "2026-12-15", period_end_date: "2026-12-16",
  invoice_count: 2, net_total: 100, grand_total: 116, total_quantity: 2,
  total_taxes_and_charges: 16, payments: [],
  payment_activity: { sales_collected: 50, outstanding_invoice_payments: 20, customer_advances: 10,
    cash_received: 80, credit_sales: 66, credit_outstanding: 60, reconciled_existing_credits: 6 },
  invoices: [
    { name: "INV-1", doctype: "Sales Invoice", posting_date: "2026-12-15", posting_time: "23:59:02.123456", customer: "Customer", grand_total: 58, is_return: false },
    { name: "INV-2", doctype: "Sales Invoice", posting_date: "2026-12-16", posting_time: "00:01:00", customer: "Customer", grand_total: 58, is_return: false },
  ],
};
describe("Shift overview", () => {
  it("preserves server metrics, date boundaries and collapsible sections without submitting a close", async () => {
    const container = document.createElement("div");
    const root = createRoot(container);
    const close = vi.fn(), refresh = vi.fn();
    await act(async () => root.render(<ShiftOverview profile="Retail" preview={preview} currency="KES" loading={false} disabled={false} onRefresh={refresh} onClose={close} onBack={vi.fn()} />));
    expect(container.textContent).toContain("Cash received");
    expect(container.textContent).toContain("Credits reconciled");
    expect(container.textContent).toContain("15/12/2026 · 23:59");
    expect(container.textContent).toContain("16/12/2026 · 00:01");
    expect(container.textContent).not.toContain("123456");
    const credit = [...container.querySelectorAll("button")].find(el => el.textContent?.includes("Credit activity"))!;
    expect(credit.getAttribute("aria-expanded")).toBe("false");
    await act(async () => credit.click());
    expect(credit.getAttribute("aria-expanded")).toBe("true");
    await act(async () => (container.querySelector('[aria-label="Refresh totals"]') as HTMLButtonElement).click());
    expect(refresh).toHaveBeenCalledOnce();
    const action = [...container.querySelectorAll("button")].find(el => el.textContent === "Close shift")!;
    await act(async () => action.click());
    expect(close).toHaveBeenCalledOnce();
    await act(async () => root.unmount());
  });
  it("does not replace unavailable activity with zero and preserves refresh/close disabled states", async () => {
    const container = document.createElement("div"), root = createRoot(container);
    await act(async () => root.render(<ShiftOverview profile="Retail" preview={{ ...preview, payment_activity: undefined }} loading={false} refreshing disabled onRefresh={vi.fn()} onClose={vi.fn()} onBack={vi.fn()} />));
    expect(container.textContent).toContain("Unavailable");
    expect((container.querySelector('[aria-label="Refresh totals"]') as HTMLButtonElement).disabled).toBe(true);
    expect([...container.querySelectorAll("button")].filter(el => el.textContent === "Close shift").every(el => el.disabled)).toBe(true);
    await act(async () => root.unmount());
  });
});
