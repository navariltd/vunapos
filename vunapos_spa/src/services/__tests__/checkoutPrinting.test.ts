// @vitest-environment jsdom
import { beforeEach, expect, it, vi } from "vitest";
import { autoPrintCheckoutReceipt, printCheckoutReceiptInBrowser } from "../checkoutPrinting";
import { printHtml } from "../../lib/printHtml";
import { prepareKitchenPrinter } from "../kitchenPrinting";
import { wakeReceiptCheck } from "../receiptWake";
import { retailPrintStatus, retailReceiptHtml } from "../../lib/apiClient";
import type { SubmitCartResult } from "../../features/pos/stores/cartStore";

vi.mock("../kitchenPrinting", () => ({ prepareKitchenPrinter: vi.fn() }));
vi.mock("../../lib/printHtml", () => ({ printHtml: vi.fn() }));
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
  await Promise.all([autoPrintCheckoutReceipt(sale, "Retail", "Till A"), autoPrintCheckoutReceipt(sale, "Retail", "Till A")]);
  await autoPrintCheckoutReceipt(sale, "Retail", "Till A");
  expect(prepareKitchenPrinter).toHaveBeenCalledExactlyOnceWith("Till A", "Retail", "retail");
  expect(print).toHaveBeenCalledExactlyOnceWith("<p>Receipt</p>");
});
it("leaves held and approval drafts alone", async () => {
  await autoPrintCheckoutReceipt({ ...result, invoice: { ...result.invoice, docstatus: 0 } }, "Retail", "Till A");
  expect(print).not.toHaveBeenCalled();
});
it("uses supplied receipt HTML or renders the configured format only when requested", async () => {
  await printCheckoutReceiptInBrowser(result, "Roll");
  await printCheckoutReceiptInBrowser({ ...result, printPayload: null }, "Roll");
  expect(retailReceiptHtml).not.toHaveBeenCalled();
  expect(printHtml).toHaveBeenCalledExactlyOnceWith("<p>Receipt</p>");
  vi.mocked(retailReceiptHtml).mockResolvedValue("Rendered");
  await printCheckoutReceiptInBrowser({ ...result, printPayload: null, renderBrowserReceipt: true }, "Roll");
  expect(retailReceiptHtml).toHaveBeenCalledExactlyOnceWith("Sales Invoice", "INV-1", "Roll");
  expect(printHtml).toHaveBeenLastCalledWith("Rendered");
});
it.each(["Sales Invoice", "POS Invoice"])("renders a submitted restaurant %s on the billing till, not the kitchen printer", async doctype => {
  vi.mocked(retailReceiptHtml).mockResolvedValue("<p>Customer receipt</p>");
  await autoPrintCheckoutReceipt(
    { invoice: { ...result.invoice, doctype }, printPayload: null },
    "Cafe Cashier", "Front Counter", "Cafe Receipt",
  );
  expect(retailPrintStatus).not.toHaveBeenCalled();
  expect(retailReceiptHtml).toHaveBeenCalledExactlyOnceWith(doctype, "INV-1", "Cafe Receipt");
  expect(prepareKitchenPrinter).toHaveBeenCalledExactlyOnceWith("Front Counter", "Cafe Cashier", "retail");
  expect(print).toHaveBeenCalledExactlyOnceWith("<p>Customer receipt</p>");
});
it("renders a queued sale only after the server confirms submission", async () => {
  vi.mocked(retailPrintStatus).mockResolvedValue({ docstatus: 1 });
  vi.mocked(retailReceiptHtml).mockResolvedValue("Paid");
  await autoPrintCheckoutReceipt({ invoice: { ...result.invoice, docstatus: 0, queue_status: "Queued" }, printPayload: null }, "Retail", "Till A", "Roll");
  expect(retailReceiptHtml).toHaveBeenCalledWith("Sales Invoice", "INV-1", "Roll");
  expect(print).toHaveBeenCalledExactlyOnceWith("Paid");
});
it("does not resend after a lost printer response", async () => {
  print.mockRejectedValueOnce(new Error("connection lost"));
  await expect(autoPrintCheckoutReceipt(result, "Retail", "Till A")).rejects.toThrow("connection lost");
  await autoPrintCheckoutReceipt(result, "Retail", "Till A");
  expect(print).toHaveBeenCalledTimes(1);
});

it("does not print a queued checkout that requires review", async () => {
  vi.mocked(retailPrintStatus).mockResolvedValue({ docstatus: 1, queue_status: "Requires Review" });
  const queued: SubmitCartResult = { ...result, invoice: { ...result.invoice, docstatus: 0, queue_status: "Queued" } };
  await expect(autoPrintCheckoutReceipt(queued, "Retail", "Till A")).rejects.toThrow("Checkout Queue");
  expect(print).not.toHaveBeenCalled();
});

it.each(["matching event", "poll fallback"])("confirms queued receipts via %s", async path => {
  vi.useFakeTimers();
  try {
    vi.mocked(retailPrintStatus).mockResolvedValueOnce({ docstatus: 0 }).mockResolvedValueOnce({ docstatus: 1 });
    const job = autoPrintCheckoutReceipt({ ...result, invoice: { ...result.invoice, docstatus: 0, queue_status: "Queued" } }, "Retail", "Till A");
    wakeReceiptCheck("Other profile", "Sales Invoice", "INV-1");
    await vi.advanceTimersByTimeAsync(0);
    expect(retailPrintStatus).toHaveBeenCalledTimes(1);
    expect(print).not.toHaveBeenCalled();
    if (path === "matching event") wakeReceiptCheck("Retail", "Sales Invoice", "INV-1");
    else await vi.advanceTimersByTimeAsync(4000);
    await job;
    expect(retailPrintStatus).toHaveBeenCalledTimes(2);
    expect(print).toHaveBeenCalledTimes(1);
  } finally {
    vi.useRealTimers();
  }
});
