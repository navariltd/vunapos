import type { InvoiceDTO } from "../pos/types";

// Pending drafts can be queued, failed, or waiting for a workflow. Only a
// submitted document is a receipt; none of these states calls for a second payment.
export function pendingBillMessage(invoice: Pick<InvoiceDTO, "name" | "docstatus" | "queue_status">) {
  const bill = `Bill ${invoice.name}`;
  if (invoice.docstatus === 2 || invoice.queue_status === "Cancelled")
    return `${bill} was cancelled. Ask accounts to review recorded payments before collecting again.`;
  switch (invoice.queue_status) {
    case "Queued":
    case "Processing":
      return `${bill} is ${invoice.queue_status === "Queued" ? "queued" : "being submitted"}. Tables stay occupied until it posts. Track it in Sales History → Checkout Queue.`;
    case "Failed":
      return `${bill} failed to submit. Do not collect payment again. Review and retry it in Sales History → Checkout Queue.`;
    case "Requires Review":
      return `${bill} needs operator review. Do not collect payment again. Check Sales History → Checkout Queue.`;
    default:
      return `${bill} is awaiting workflow approval in Desk. Tables remain occupied until submission.`;
  }
}
