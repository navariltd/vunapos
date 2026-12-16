import { ArrowLeft, ExternalLink } from "lucide-react";
import { useEffect, useRef } from "react";
import { Button } from "../../../components/ui/Button";
import { statusBadgeClass } from "../utils";
import type { Details } from "./InvoiceDetailsPage";

/** Read-only, permission-filtered Payment Entry summary, matching the native view. */
export function LinkedPaymentEntryDetails({
  payment,
  invoiceName,
  backLabel,
  isOrder = false,
  money,
  onBack,
}: {
  payment?: Omit<Details["payment_entries"][number], "allocated_amount" | "docstatus" | "mode_of_payment"> & { allocated_amount?: number; docstatus?: number; mode_of_payment?: string | null; reference_no?: string | null; remarks?: string | null };
  invoiceName?: string;
  backLabel?: string;
  isOrder?: boolean;
  money: (amount: number) => string;
  onBack: () => void;
}) {
  const heading = useRef<HTMLHeadingElement>(null);
  useEffect(() => {
    heading.current?.focus({ preventScroll: true });
  }, []);
  const status =
    payment?.docstatus === 2
      ? "Cancelled"
      : payment?.docstatus === 0
        ? "Draft"
        : "Submitted";
  const [year, month, day] = (payment?.posting_date || "")
    .split(" ")[0]
    .split("-");
  return (
    <section
      aria-label="Linked Payment Entry"
      className="min-h-0 flex-1 overflow-y-auto p-4 sm:p-6"
    >
      <div className="mx-auto max-w-3xl">
        <header className="flex items-start gap-3 border-b border-outline-variant pb-5">
          <Button
            variant="ghost"
            size="icon"
            className="shrink-0"
            aria-label={backLabel || (isOrder ? "Back to order" : "Back to invoice")}
            onClick={onBack}
          >
            <ArrowLeft size={20} />
          </Button>
          <div className="min-w-0">
            <p className="text-xs text-on-surface-variant">Payment Entry</p>
            <h1
              ref={heading}
              tabIndex={-1}
              className="mt-1 break-words text-lg font-semibold focus:outline-none [overflow-wrap:anywhere]"
            >
              {payment?.name || "Payment unavailable"}
            </h1>
            {payment && typeof payment.docstatus === "number" && (
              <span
                className={`mt-2 inline-flex rounded-full px-2 py-1 text-xs font-medium ${statusBadgeClass(status)}`}
              >
                {status}
              </span>
            )}
          </div>
        </header>
        {payment ? (
          <>
            <div className="my-5 rounded-lg bg-surface-container p-4 sm:p-5">
              <p className="text-xs text-on-surface-variant">Received</p>
              <p className="mt-1 break-words text-2xl font-semibold tabular-nums">
                {money(payment.received_amount)}
              </p>
              <dl className="mt-4 space-y-3 border-t border-outline-variant pt-4 text-sm">
                {[
                  ...(invoiceName && typeof payment.allocated_amount === "number" ? [[
                    isOrder
                      ? "Applied to this order"
                      : "Applied to this invoice",
                    money(payment.allocated_amount),
                  ]] : []),
                  ["Unallocated", money(payment.unallocated_amount)],
                ].map(([label, value]) => (
                  <div
                    key={label}
                    className="flex flex-wrap justify-between gap-2"
                  >
                    <dt className="text-on-surface-variant">{label}</dt>
                    <dd className="min-w-0 break-words text-right font-medium tabular-nums">
                      {value}
                    </dd>
                  </div>
                ))}
              </dl>
            </div>
            <h2 className="mb-3 text-sm font-semibold">Payment details</h2>
            <dl className="space-y-3 text-sm">
              {[
                ["Posting date", day ? `${day}/${month}/${year}` : "—"],
                ["Payment mode", payment.mode_of_payment || "Unspecified"],
                ...(invoiceName ? [[isOrder ? "Sales Order" : "Invoice", invoiceName]] : []),
                ...(payment.reference_no ? [["Reference / cheque no.", payment.reference_no]] : []),
                ...(payment.remarks ? [["Remarks", payment.remarks]] : []),
              ].map(([label, value]) => (
                <div
                  key={label}
                  className="flex flex-wrap justify-between gap-2"
                >
                  <dt className="text-on-surface-variant">{label}</dt>
                  <dd className="min-w-0 break-words text-right [overflow-wrap:anywhere]">
                    {value}
                  </dd>
                </div>
              ))}
            </dl>
            <a
              className="mt-6 inline-flex min-h-11 items-center gap-2 rounded-md border border-outline-variant px-4 text-sm hover:bg-surface-container focus-visible:outline-primary"
              href={`/app/payment-entry/${encodeURIComponent(payment.name)}`}
              target="_blank"
              rel="noreferrer"
            >
              <ExternalLink size={16} />
              Open in Desk
            </a>
          </>
        ) : (
          <p role="alert" className="py-5 text-sm text-on-surface-variant">
            This payment is no longer available in this document’s permitted
            linked payments.
          </p>
        )}
      </div>
    </section>
  );
}
