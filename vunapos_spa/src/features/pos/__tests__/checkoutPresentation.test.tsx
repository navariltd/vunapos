import { describe, expect, it, vi } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { CheckoutDialog } from "../components/CheckoutDialog";
import { kraPin } from "../kraPin";
import type { InvoiceDTO, GatewayPaymentLinkDTO } from "../types";

const state = vi.hoisted(() => ({ invoice: null as unknown, isMutating: false }));
vi.mock("../stores/cartStore", () => ({ useCartStore: (select: (value: typeof state) => unknown) => select(state) }));
vi.mock("../hooks/useGatewayPaymentRealtime", () => ({ useGatewayPaymentRealtime: () => {} }));

const invoice = (name: string, amount: number) => ({ doctype: "Sales Invoice", name, customer: "Guest", items: [
  { item_code: name, item_name: name, row_name: name, qty: 1, uom: "Nos", rate: amount, amount },
], taxes: [], payments: [], totals: { net_total: amount, grand_total: amount, rounded_total: amount } }) as unknown as InvoiceDTO;

describe("walk-in receipt PIN", () => {
  it.each([false, true])("respects the profile sale-type lock (%s)", (locked) => {
    state.invoice = invoice("Invoice", 100);
    const html = renderToStaticMarkup(<CheckoutDialog isOpen allowCreditSales
      defaultSaleType="Credit Sale" lockSaleType={locked}
      modesOfPayment={[{ mode_of_payment: "Cash", default: 1 }]}
      onClose={vi.fn()} onClear={vi.fn()} onHold={vi.fn()} onConfirm={vi.fn()} onPreviewLoyalty={vi.fn()} />);
    const toggle = html.match(/<button[^>]*aria-label="Enable credit sale"[^>]*>/)?.[0];
    expect(toggle).toContain('aria-checked="true"');
    expect(toggle?.includes('disabled=""')).toBe(locked);
  });
  it("accepts only a complete plain PIN", () => {
    expect(kraPin(" p051234567a ")).toBe("P051234567A");
    for (const scan of ["1234567890123", "P05123456A", "https://example.org/P051234567A"])
      expect(kraPin(scan)).toBeNull();
  });

  it.each([[true, null, true], [true, "", false], [true, "P051234567A", false], [false, null, false]] as const)(
    "walk-in %s, choice %s: gate %s", (walkin, value, gated) => {
      const html = renderToStaticMarkup(<CheckoutDialog isOpen
        customer={{ customer: "Guest", customer_name: "Guest", is_walkin: walkin }}
        walkInPin={{ value, choose: vi.fn() }} presentation={{ invoice: invoice("Meal", 200), isSubmitting: false }}
        modesOfPayment={[]} onClose={vi.fn()} onClear={vi.fn()} onHold={vi.fn()} onConfirm={vi.fn()} onPreviewLoyalty={vi.fn()} />);
      expect(html.includes("KRA PIN for this receipt?")).toBe(gated);
      expect(html.includes("Meal")).toBe(!gated);
    });
});

describe("controlled restaurant checkout", () => {
  it("shows the native additional discount so a charge waiver is not a hidden total change", () => {
    const bill = invoice("Pizza", 200);
    bill.items[0].distributed_discount_amount = 100;
    bill.totals.net_total = 100;
    bill.totals.grand_total = 100;
    bill.totals.rounded_total = 100;
    const html = renderToStaticMarkup(<CheckoutDialog isOpen hideCartActions
      presentation={{ invoice: bill, isSubmitting: false }}
      modesOfPayment={[{ mode_of_payment: "Cash", default: 1 }]} currency="KES"
      onClose={vi.fn()} onClear={vi.fn()} onHold={vi.fn()} onConfirm={vi.fn()} onPreviewLoyalty={vi.fn()} />);
    expect(html).toContain("Additional discount (excl.)");
    expect(html).toContain("100.00");
  });

  it("renders the session bill without replacing the retail cart or offering cart mutation actions", () => {
    state.invoice = invoice("Retail item", 999);
    const html = renderToStaticMarkup(<CheckoutDialog isOpen hideCartActions
      presentation={{ invoice: invoice("Restaurant dish", 250), isSubmitting: false }}
      modesOfPayment={[{ mode_of_payment: "Cash", default: 1 }]} currency="KES"
      onClose={vi.fn()} onClear={vi.fn()} onHold={vi.fn()} onConfirm={vi.fn()} onPreviewLoyalty={vi.fn()} />);
    expect(html).toContain("Restaurant dish");
    expect(html).not.toContain("Retail item");
    expect(html).not.toContain(" Hold");
    expect(html).not.toContain(" Clear");
    expect(html).toMatch(/class="grid shrink-0 grid-cols-2[^"]*xl:justify-end/);
    expect(state.invoice).toMatchObject({ name: "Retail item" });
  });

  it("retains retail presentation when no override was supplied", () => {
    state.invoice = invoice("Retail item", 999);
    const html = renderToStaticMarkup(<CheckoutDialog isOpen modesOfPayment={[{ mode_of_payment: "Cash", default: 1 }]}
      onClose={vi.fn()} onClear={vi.fn()} onHold={vi.fn()} onConfirm={vi.fn()} onPreviewLoyalty={vi.fn()} />);
    expect(html).toContain("Retail item");
    expect(html).toContain("Hold");
    expect(html).not.toMatch(/class="grid shrink-0 grid-cols-2[^"]*xl:justify-end/);
  });

  it("restores verified gateway state instead of presenting a fresh payment prompt", () => {
    const recovered = { name: "VPGL-1", mode_of_payment: "M-Pesa", amount: 250, status: "Paid", transaction_reference: "CONFIRMED" } as GatewayPaymentLinkDTO;
    const html = renderToStaticMarkup(<CheckoutDialog isOpen hideCartActions
      presentation={{ invoice: invoice("Restaurant dish", 250), isSubmitting: false }} initialGatewayLinks={[recovered]}
      modesOfPayment={[{ mode_of_payment: "Cash", default: 1 }, { mode_of_payment: "M-Pesa", payment_gateway: "Test Gateway" }]} currency="KES"
      onClose={vi.fn()} onClear={vi.fn()} onHold={vi.fn()} onConfirm={vi.fn()} onPreviewLoyalty={vi.fn()} />);
    expect(html).toContain("Verified gateway payment");
    expect(html).toContain("CONFIRMED");
  });

  it("marks both allocated modes in a split and keeps the reference outside the mode button", () => {
    const recovered = { name: "VPGL-2", mode_of_payment: "M-Pesa", amount: 900, status: "Paid", transaction_reference: "MPESA-123" } as GatewayPaymentLinkDTO;
    const html = renderToStaticMarkup(<CheckoutDialog isOpen hideCartActions
      presentation={{ invoice: invoice("Split bill", 1707), isSubmitting: false }} initialGatewayLinks={[recovered]}
      modesOfPayment={[{ mode_of_payment: "Cash", default: 1 }, { mode_of_payment: "M-Pesa", payment_gateway: "Gateway" }, { mode_of_payment: "Card" }]} currency="KES"
      onClose={vi.fn()} onClear={vi.fn()} onHold={vi.fn()} onConfirm={vi.fn()} onPreviewLoyalty={vi.fn()} />);
    const buttons = html.match(/<button\b[^>]*aria-pressed="[^"]*"[^>]*>[\s\S]*?<\/button>/g) ?? [];
    for (const name of ["Cash", "M-Pesa"]) {
      expect(buttons.find(button => button.includes(name))).toContain('aria-pressed="true"');
    }
    expect(buttons.find(button => button.includes("Card"))).toContain('aria-pressed="false"');
    expect(buttons.join("")).not.toContain("MPESA-123");
    expect(html).toContain("Ref: MPESA-123");
  });
});
