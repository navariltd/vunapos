// @vitest-environment jsdom
import { beforeEach, expect, it, vi } from "vitest";
import { autoPrintRetailReceipt } from "../retailPrinting";
import { prepareKitchenPrinter } from "../kitchenPrinting";
import { retailPrintStatus, retailReceiptHtml } from "../../lib/apiClient";
import type { SubmitCartResult } from "../../features/pos/stores/cartStore";

vi.mock("../kitchenPrinting", () => ({ prepareKitchenPrinter: vi.fn() }));
vi.mock("../../lib/apiClient", () => ({ retailPrintStatus: vi.fn(), retailReceiptHtml: vi.fn() }));
const print = vi.fn();
const result: SubmitCartResult = {
  invoice: { docstatus: 1, doctype: "Sales Invoice", name: "INV-1", items: [], totals: {} },
  printPayload: { invoice_doctype: "Sales Invoice", invoice_name: "INV-1", html: "<p>Receipt</p>" },
};
beforeEach(() => {
  sessionStorage.clear();
  vi.resetAllMocks();
  vi.mocked(prepareKitchenPrinter).mockResolvedValue(print);
});

it.each(["Sales Invoice", "Sales Order", "POS Invoice"])("dispatches one %s on repeated checkout responses", async doctype => {
  const sale = { ...result, invoice: { ...result.invoice, doctype } };
  await Promise.all([autoPrintRetailReceipt(sale, "Retail", "Till A"), autoPrintRetailReceipt(sale, "Retail", "Till A")]);
  await autoPrintRetailReceipt(sale, "Retail", "Till A");
  expect(prepareKitchenPrinter).toHaveBeenCalledExactlyOnceWith("Till A", "Retail", "retail");
  expect(print).toHaveBeenCalledExactlyOnceWith("<p>Receipt</p>");
});
it("leaves held and approval drafts alone", async () => {
  await autoPrintRetailReceipt({ ...result, invoice: { ...result.invoice, docstatus: 0 } }, "Retail", "Till A");
  expect(print).not.toHaveBeenCalled();
});
it("renders a queued sale only after the server confirms submission", async () => {
  vi.mocked(retailPrintStatus).mockResolvedValue({ docstatus: 1 });
  vi.mocked(retailReceiptHtml).mockResolvedValue("Paid");
  await autoPrintRetailReceipt({ invoice: { ...result.invoice, docstatus: 0, queue_status: "Queued" }, printPayload: null }, "Retail", "Till A", "Roll");
  expect(retailReceiptHtml).toHaveBeenCalledWith("Sales Invoice", "INV-1", "Roll");
  expect(print).toHaveBeenCalledExactlyOnceWith("Paid");
});
it("does not resend after a lost printer response", async () => {
  print.mockRejectedValueOnce(new Error("connection lost"));
  await expect(autoPrintRetailReceipt(result, "Retail", "Till A")).rejects.toThrow("connection lost");
  await autoPrintRetailReceipt(result, "Retail", "Till A");
  expect(print).toHaveBeenCalledTimes(1);
});
