import { retailPrintStatus, retailReceiptHtml } from "../lib/apiClient";
import type { SubmitCartResult } from "../features/pos/stores/cartStore";
import { prepareKitchenPrinter } from "./kitchenPrinting";

const inFlight = new Set<string>();

// Only checkout on the originating till calls this function. A queue broadcast
// is shared by all registers and must never by itself cause a receipt to print.
export async function autoPrintCheckoutReceipt(
  { invoice, printPayload }: SubmitCartResult,
  profile: string,
  printer: string,
  format?: string | null,
) {
  const queued = invoice.queue_status === "Queued" || invoice.queue_status === "Processing";
  if (invoice.docstatus !== 1 && !queued) return;
  const key = JSON.stringify(["vunapos-receipt", profile, invoice.doctype, invoice.name]);
  if (inFlight.has(key) || sessionStorage.getItem(key)) return;
  inFlight.add(key);
  try {
    if (invoice.docstatus !== 1) {
      let submitted = false;
      for (let attempt = 0; attempt < 30; attempt++) {
        const status = await retailPrintStatus(profile, invoice.doctype, invoice.name);
        if (status.docstatus === 1) {
          submitted = true;
          break;
        }
        if (status.docstatus === 2 || ["Failed", "Requires Review", "Cancelled"].includes(status.queue_status || "")) {
          throw new Error("Check the invoice in the Checkout Queue.");
        }
        await new Promise(resolve => setTimeout(resolve, 4000));
      }
      if (!submitted) throw new Error("The invoice is still awaiting submission.");
    }
    const html = printPayload?.html || await retailReceiptHtml(invoice.doctype, invoice.name, format);
    const print = await prepareKitchenPrinter(printer, profile, "retail");
    // Once dispatch starts QZ may receive the job even if the connection drops.
    // Explicit reprints through Sales History are always available.
    sessionStorage.setItem(key, "dispatched");
    await print(html);
  } finally {
    inFlight.delete(key);
  }
}
