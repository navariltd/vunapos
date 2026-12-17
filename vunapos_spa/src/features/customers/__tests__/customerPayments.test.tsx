// @vitest-environment jsdom
import { act } from "react";
import { createRoot } from "react-dom/client";
import { expect, it, vi } from "vitest";
import { CustomerDetailsPage } from "../CustomerDetailsPage";

vi.mock("frappe-react-sdk", () => ({ useFrappeGetCall: () => ({ data: { ok: true, data: {
  customer: { customer: "C-1", customer_name: "Customer", currency: "KES" }, balance: 0, loyalty: null,
  invoices: [], payments: Array.from({ length: 7 }, (_, i) => ({ name: `PAY-${i + 1}`, posting_date: "2026-12-16", mode_of_payment: "Cash", received_amount: 100, unallocated_amount: 50, reference_no: "CHEQUE-42" })), as_of: "2026-12-16",
} }, mutate: vi.fn() }) }));
vi.mock("../CustomerAddresses", () => ({ CustomerAddresses: () => <div>Addresses</div> }));

it("uses a payment table and opens in-app details without inventing an invoice allocation", async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  const node = document.createElement("div"); document.body.appendChild(node);
  const root = createRoot(node);
  try {
    await act(async () => root.render(<CustomerDetailsPage customer="C-1" posProfile="Retail" onStartSale={vi.fn()} />));
    const table = node.querySelector('table[aria-label="Recent payments"]')!;
    expect([...table.querySelectorAll("th")].map(th => th.textContent)).toEqual(["Payment reference", "Date", "Mode", "Received", "Unallocated"]);
    expect(table.querySelectorAll("tbody tr")).toHaveLength(5);
    const showMore = [...node.querySelectorAll("button")].find(button => button.textContent === "Show more payments")!;
    await act(async () => showMore.click());
    expect(table.querySelectorAll("tbody tr")).toHaveLength(7);
    await act(async () => (table.querySelector("button") as HTMLButtonElement).click());
    const payment = node.querySelector('[aria-label="Linked Payment Entry"]')!;
    expect(payment.textContent).toContain("PAY-1");
    expect(payment.textContent).toContain("CHEQUE-42");
    expect(payment.textContent).not.toContain("Applied to this invoice");
    expect(payment.textContent).not.toContain("Submitted");
    await act(async () => (node.querySelector('[aria-label="Back to customer"]') as HTMLButtonElement).click());
    expect(node.querySelector('[aria-label="Linked Payment Entry"]')).toBeNull();
    expect(table.querySelectorAll("tbody tr")).toHaveLength(7);
  } finally { await act(async () => root.unmount()); node.remove(); vi.unstubAllGlobals(); }
});
