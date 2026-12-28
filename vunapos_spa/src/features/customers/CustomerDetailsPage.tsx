import { useState } from "react";
import { useFrappeGetCall } from "frappe-react-sdk";
import {
  ArrowLeft,
  CreditCard,
  ReceiptText,
  ShoppingCart,
  UserRound,
} from "lucide-react";

import { LinkedPaymentEntryDetails } from "../pos/components/LinkedPaymentEntryDetails";
import { statusBadgeClass } from "../pos/utils";
import { Button } from "../../components/ui/Button";
import { CustomerAddresses } from "./CustomerAddresses";
import {
  navigateToInvoice,
  navigateToCustomerPayment,
  navigateToPosPage,
} from "../../lib/stores/navigationStore";
import { unwrapVunaResponse, vunaMethods } from "../../services/vunaApi";
import type { CustomerDetailsDTO } from "../pos/types";

type Props = {
  customer: string;
  posProfile?: string;
  allowReceivePayment?: boolean;
  onStartSale: (customer: CustomerDetailsDTO["customer"]) => void;
};

function money(value: number, currency?: string | null) {
  return new Intl.NumberFormat(undefined, {
    style: currency ? "currency" : "decimal",
    currency: currency || undefined,
  }).format(value);
}

export function CustomerDetailsPage({
  customer,
  posProfile,
  onStartSale,
  allowReceivePayment = false,
}: Props) {
  const [selectedPayment, setSelectedPayment] = useState<CustomerDetailsDTO["payments"][number] | null>(null);
  const [invoiceCount, setInvoiceCount] = useState(5);
  const [paymentCount, setPaymentCount] = useState(5);
  const [moreOpen, setMoreOpen] = useState(false);
  const response = useFrappeGetCall<unknown>(
    vunaMethods.getCustomerDetails,
    { pos_profile: posProfile, customer },
    posProfile ? ["vunapos_customer_details", posProfile, customer] : null,
  );
  let details: CustomerDetailsDTO | null = null;
  let parseError: string | null = null;
  if (response.data) {
    try {
      details = unwrapVunaResponse<CustomerDetailsDTO>(response.data);
    } catch (error) {
      parseError =
        error instanceof Error ? error.message : "Unable to load customer";
    }
  }
  if (response.isLoading)
    return (
      <section className="flex flex-1 items-center justify-center">
        <p className="text-sm text-on-surface-variant">
          Loading customer details...
        </p>
      </section>
    );
  const error = parseError || response.error?.message;
  if (error || !details)
    return (
      <section className="flex flex-1 items-center justify-center p-6">
        <div className="max-w-md text-center">
          <p className="text-sm text-error">{error || "Customer not found"}</p>
          <Button
            className="mt-3"
            variant="ghost"
            onClick={() => navigateToPosPage("Customers")}
          >
            Back to customers
          </Button>
        </div>
      </section>
    );

  const { customer: row } = details;
  const contact = details.contact;
  const knownBalance = typeof details.balance === "number" && Number.isFinite(details.balance);
  const paymentPrimary = allowReceivePayment && knownBalance && details.balance > 0;
  const invoiceStatus = (status: string) => <span className={`inline-flex rounded-full px-2 py-0.5 text-xs ${statusBadgeClass(status)}`}>{status}</span>;
  return (
    <>
    {selectedPayment && <div className="retail-theme flex min-h-0 flex-1 flex-col bg-surface"><LinkedPaymentEntryDetails payment={selectedPayment} backLabel="Back to customer" money={amount => money(amount, row.currency)} onBack={() => setSelectedPayment(null)} /></div>}
    <section style={selectedPayment ? { display: "none" } : undefined} className="retail-theme min-h-0 flex-1 overflow-y-auto bg-surface p-4 pb-6">
      <div className="mx-auto flex w-full max-w-6xl flex-col gap-5">
        <header className="flex min-w-0 items-start gap-3">
          <button className="flex min-h-11 min-w-11 items-center justify-center rounded-lg text-on-surface-variant hover:bg-surface-container-low"
            onClick={() => navigateToPosPage("Customers")} aria-label="Back to customers"><ArrowLeft className="size-5" /></button>
          <div className="min-w-0"><h2 className="break-words text-xl font-semibold">{row.customer_name}</h2>
            <p className="break-all text-xs text-on-surface-variant">{row.customer}</p>
            <p className="mt-1 hidden text-sm text-on-surface-variant md:block">{[row.customer_group, row.customer_type, row.territory].filter(Boolean).join(" · ")}</p>
          </div>
        </header>
        <div className="grid gap-4 rounded-lg bg-surface-container-low p-4 sm:grid-cols-[2fr_1fr]">
          <div><p className="text-xs text-on-surface-variant">Current balance</p>
            <p className="mt-1 break-words text-2xl font-semibold tabular-nums">{knownBalance ? money(details.balance, row.currency) : "Unavailable"}</p></div>
          <div className="text-sm"><p className="text-xs text-on-surface-variant">Loyalty points</p>
            <p>{details.loyalty ? details.loyalty.points.toLocaleString() : "Not enrolled"}</p>
            <p className="text-xs text-on-surface-variant">{details.loyalty?.tier || details.loyalty?.program}</p></div>
        </div>
        <div className="flex flex-wrap gap-2">
          <Button className="min-w-0 flex-1 gap-2 sm:flex-none" variant={paymentPrimary ? "ghost" : "primary"} onClick={() => onStartSale(row)}><ShoppingCart className="size-4 shrink-0" />New sale</Button>
          {allowReceivePayment && <Button className="min-w-0 flex-1 gap-2 sm:flex-none" variant={paymentPrimary ? "primary" : "ghost"} onClick={() => navigateToCustomerPayment(row.customer)}><CreditCard className="size-4 shrink-0" />Receive payment</Button>}
        </div>
        <div className="grid gap-5 border-t border-outline-variant pt-4 md:grid-cols-2">
          <section className="min-w-0">
            <h3 className="flex items-center gap-2 font-semibold"><UserRound className="size-4" />Contact information</h3>
            <div className="mt-3 space-y-2 break-words text-sm">
              <p>{row.mobile_no || contact?.mobile_no || contact?.phone || "No phone number"}</p>
              <p className="break-all">{row.email_id || contact?.email_id || "No email address"}</p>
              {row.tax_id && <p>Tax ID: {row.tax_id}</p>}
            </div>
          </section>
          <CustomerAddresses key={`${posProfile}:${customer}`} details={details} profile={posProfile} refresh={() => void response.mutate()} />
        </div>
        <section className="border-t border-outline-variant pt-4">
          <h3 className="mb-3 flex items-center gap-2 font-semibold"><ReceiptText className="size-4" />Recent invoices</h3>
          {details.invoices.length ? <>
            <table className="hidden w-full table-fixed text-left text-sm md:table">
              <thead className="text-xs text-on-surface-variant"><tr><th className="w-[30%] pb-3 font-medium">Invoice</th><th className="pb-3 font-medium">Date</th><th className="pb-3 text-right font-medium">Grand total</th><th className="pb-3 text-right font-medium">Outstanding</th><th className="pb-3 pl-3 font-medium">Status</th></tr></thead>
              <tbody>{details.invoices.slice(0, invoiceCount).map(invoice => <tr key={invoice.name} className="border-t border-outline-variant">
                <td className="break-all py-3 pr-3"><button className="text-left font-medium text-primary hover:underline" onClick={() => navigateToInvoice(invoice.name, invoice.doctype)}>{invoice.name}</button></td>
                <td className="text-xs text-on-surface-variant">{formatDate(invoice.posting_date)}</td>
                <td className="break-words text-right tabular-nums">{money(invoice.grand_total, invoice.currency)}</td>
                <td className="break-words text-right tabular-nums">{money(invoice.outstanding_amount, invoice.currency)}</td>
                <td className="pl-3">{invoiceStatus(invoice.status)}</td>
              </tr>)}</tbody>
            </table>
            <div className="md:hidden">{details.invoices.slice(0, invoiceCount).map(invoice => <button key={invoice.name} onClick={() => navigateToInvoice(invoice.name, invoice.doctype)}
              className="flex w-full flex-wrap justify-between gap-2 border-b border-outline-variant py-3 text-left text-sm">
              <span className="min-w-0 flex-1"><span className="block break-all font-medium">{invoice.name}</span><span className="text-xs text-on-surface-variant">{formatDate(invoice.posting_date)}</span></span>
              <span className="max-w-[50%] space-y-1 text-right"><span className="block break-words font-semibold tabular-nums">{money(invoice.grand_total, invoice.currency)}</span>{invoiceStatus(invoice.status)}</span>
              {invoice.outstanding_amount !== 0 && <span className="w-full text-right text-xs tabular-nums text-on-surface-variant">Outstanding {money(invoice.outstanding_amount, invoice.currency)}</span>}
            </button>)}</div>
          </> : <p className="py-3 text-sm text-on-surface-variant">No submitted invoices available.</p>}
        </section>
        {details.invoices.length > 5 && <Button variant="ghost" onClick={() => setInvoiceCount(invoiceCount >= details.invoices.length ? 5 : invoiceCount + 5)}>{invoiceCount >= details.invoices.length ? "Show fewer invoices" : "Show more invoices"}</Button>}
        <section className="border-t border-outline-variant pt-4">
          <h3 className="mb-3 flex items-center gap-2 font-semibold"><CreditCard className="size-4" />Recent payments</h3>
          {details.payments.length ? <>
            <table aria-label="Recent payments" className="hidden w-full table-fixed text-left text-sm md:table">
              <thead className="text-xs text-on-surface-variant"><tr>
                <th className="w-[30%] pb-3 font-medium">Payment reference</th><th className="pb-3 font-medium">Date</th><th className="pb-3 font-medium">Mode</th><th className="pb-3 text-right font-medium">Received</th><th className="pb-3 text-right font-medium">Unallocated</th>
              </tr></thead>
              <tbody>{details.payments.slice(0, paymentCount).map(payment => <tr key={payment.name} className="border-t border-outline-variant">
                <td className="break-all py-3 pr-3"><button className="text-left font-medium text-primary hover:underline" onClick={() => setSelectedPayment(payment)}>{payment.name}</button></td>
                <td className="text-xs text-on-surface-variant">{formatDate(payment.posting_date)}</td>
                <td className="break-words pr-3">{payment.mode_of_payment || "Unspecified"}</td>
                <td className="break-words text-right tabular-nums">{money(payment.received_amount, row.currency)}</td>
                <td className="break-words text-right tabular-nums">{money(payment.unallocated_amount, row.currency)}</td>
              </tr>)}</tbody>
            </table>
            <div className="md:hidden">{details.payments.slice(0, paymentCount).map(payment => <button key={payment.name} onClick={() => setSelectedPayment(payment)} className="flex w-full flex-wrap justify-between gap-2 border-b border-outline-variant py-3 text-left text-sm">
              <span className="min-w-0 flex-1"><span className="block break-all font-medium">{payment.name}</span><span className="text-xs text-on-surface-variant">{formatDate(payment.posting_date)} · {payment.mode_of_payment || "Unspecified"}</span></span>
              <span className="max-w-[50%] text-right tabular-nums"><span className="block break-words font-semibold">{money(payment.received_amount, row.currency)}</span><span className="block break-words text-xs text-on-surface-variant">Unallocated {money(payment.unallocated_amount, row.currency)}</span></span>
            </button>)}</div>
          </> : <p className="py-3 text-sm text-on-surface-variant">No permitted Payment Entries available.</p>}
        </section>
        {details.payments.length > 5 && <Button variant="ghost" onClick={() => setPaymentCount(paymentCount >= details.payments.length ? 5 : paymentCount + 5)}>{paymentCount >= details.payments.length ? "Show fewer payments" : "Show more payments"}</Button>}
        <section className="border-t border-outline-variant pt-4">
          <button className="flex min-h-11 w-full items-center justify-between text-left font-semibold md:hidden" aria-expanded={moreOpen} onClick={() => setMoreOpen(!moreOpen)}>Additional customer information<span className="md:hidden">{moreOpen ? "−" : "+"}</span></button>
          <h3 className="mb-3 hidden font-semibold md:block">Additional customer information</h3>
          <dl className={`${moreOpen ? "grid" : "hidden"} gap-3 text-sm md:grid md:grid-cols-2`}>
            {[["Customer group", row.customer_group], ["Customer type", row.customer_type], ["Territory", row.territory], ["Last purchase", row.last_purchase_date ? formatDate(row.last_purchase_date) : "No purchases"], ["Last updated", formatDateTime(details.as_of)]].map(([label, value]) => <div key={label} className="flex min-w-0 justify-between gap-4"><dt className="text-on-surface-variant">{label}</dt><dd className="min-w-0 break-words text-right">{value || "—"}</dd></div>)}
          </dl>
        </section>
      </div>
    </section>
    </>
  );
}

function formatDate(value?: string) {
  if (!value) return "-";
  const date = value.split(" ")[0];
  const [year, month, day] = date.split("-");
  return year && month && day ? `${day}/${month}/${year}` : date;
}

function formatTime(value?: string) {
  if (!value) return "";
  const time = value.split(" ")[1] || value;
  const parts = time.split(".")[0].split(":");
  return parts.length >= 2
    ? `${parts[0]}:${parts[1]}:${parts[2] || "00"}`
    : time.split(".")[0];
}

function formatDateTime(value?: string) {
  const time = formatTime(value);
  return time ? `${formatDate(value)} ${time}` : formatDate(value);
}
