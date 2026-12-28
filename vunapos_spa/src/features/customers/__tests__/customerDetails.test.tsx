import { describe, expect, it, vi } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";

const state = vi.hoisted(() => ({ balance: null as number | null }));
vi.mock("frappe-react-sdk", () => ({ useFrappeGetCall: () => ({ data: {
  ok: true, data: { customer: { customer: "C-001", customer_name: "Long customer name", currency: "KES" },
    balance: state.balance, loyalty: null, invoices: [], payments: [], as_of: "2026-12-16 12:00:00" },
}, mutate: vi.fn() }) }));
vi.mock("../CustomerAddresses", () => ({ CustomerAddresses: () => <div>Addresses</div> }));
import { CustomerDetailsPage } from "../CustomerDetailsPage";

describe("Customer details presentation", () => {
  it("keeps unknown balances unavailable and payment actions permission gated", () => {
    state.balance = null;
    const html = renderToStaticMarkup(<CustomerDetailsPage customer="C-001" posProfile="Retail" onStartSale={vi.fn()} />);
    expect(html).toContain("Unavailable");
    expect(html).not.toContain("Receive payment");
    expect(html).toContain("New sale");
    expect(html).toContain("Not enrolled");
  });
  it("retains payment collection for zero balances and keeps metadata available", () => {
    state.balance = 0;
    const html = renderToStaticMarkup(<CustomerDetailsPage customer="C-001" posProfile="Retail" allowReceivePayment onStartSale={vi.fn()} />);
    expect(html).toContain("Receive payment");
    expect(html).toContain("Additional customer information");
    expect(html).toContain("16/12/2026");
    expect(html).toContain("No submitted invoices available.");
  });
});
