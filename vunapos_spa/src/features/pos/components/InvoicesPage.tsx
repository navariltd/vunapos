import { useEffect, useState, type MouseEvent, type ReactNode } from "react";
import { useFrappeGetCall } from "frappe-react-sdk";

import { Button } from "../../../components/ui/Button";
import { navigateToInvoice } from "../../../lib/stores/navigationStore";
import { unwrapVunaResponse, vunaMethods } from "../../../services/vunaApi";
import type { HeldInvoiceDTO, ModeOfPaymentDTO } from "../types";
import { statusBadgeClass } from "../utils";
import { HeldInvoicesPanel } from "./HeldInvoicesPanel";
import { CheckoutQueuePanel } from "./CheckoutQueuePanel";

type Props = {
  posProfile?: string;
  currency?: string;
  paymentModes: ModeOfPaymentDTO[];
  heldInvoices?: HeldInvoiceDTO[];
  heldLoading: boolean;
  currentShiftAvailable?: boolean;
  onBack: () => void;
  onRestoreHeld?: (invoice: HeldInvoiceDTO) => void;
  onCheckoutHeld?: (invoice: HeldInvoiceDTO) => void;
};
type Filters = {
  invoice: string;
  customer: string;
  from_date: string;
  to_date: string;
  status: string;
  payment_mode: string;
  sale_type: string;
  current_shift: string;
};
type InvoicePayment = {
  mode_of_payment: string;
  amount: number;
  transaction_reference?: string;
  ke_payment_request?: string;
};
type HistoryInvoice = {
  name: string;
  doctype: string;
  posting_date: string;
  posting_time?: string;
  due_date?: string;
  customer: string;
  customer_name?: string;
  currency?: string;
  grand_total: number;
  paid_amount: number;
  outstanding_amount: number;
  total_qty: number;
  docstatus: number;
  status: string;
  workflow_state?: string | null;
  workflow_enabled?: boolean;
  is_return: boolean;
  vunapos_credit_sale?: boolean;
  return_against?: string;
  vunapos_session_cashier?: string;
  vunapos_opening_entry?: string;
  vunapos_closing_entry?: string;
  payments: InvoicePayment[];
};
type History = {
  invoices: HistoryInvoice[];
  has_more: boolean;
  opening_entry?: string;
  summary: {
    invoice_count: number;
    returns_count: number;
    gross_sales: number;
    returns: number;
    net_sales: number;
    outstanding: number;
    credit_sales: number;
    credit_outstanding: number;
  };
};
type InvoiceTab = "history" | "orders" | "draft-orders" | "queue" | "issues";
const INVOICE_TAB_STORAGE_KEY = "vunapos.invoices-tab";
const INVOICE_FILTERS_STORAGE_KEY = "vunapos.invoices-filters";
const EMPTY_INVOICE_FILTERS: Filters = { invoice: "", customer: "", from_date: "", to_date: "", status: "", payment_mode: "", sale_type: "", current_shift: "1" };
type DraftFilters = Pick<Filters, "invoice" | "customer" | "from_date" | "to_date">;
const EMPTY_DRAFT_FILTERS: DraftFilters = { invoice: "", customer: "", from_date: "", to_date: "" };
function readInvoiceFilters(): Filters {
  if (typeof window === "undefined") return EMPTY_INVOICE_FILTERS;
  try {
    const saved = JSON.parse(window.localStorage.getItem(INVOICE_FILTERS_STORAGE_KEY) || "null");
    return saved && typeof saved === "object" ? { ...EMPTY_INVOICE_FILTERS, ...saved } : EMPTY_INVOICE_FILTERS;
  } catch { return EMPTY_INVOICE_FILTERS; }
}
const fieldClass =
  "rounded-md border border-outline-variant bg-surface px-3 py-2 text-sm outline-none focus:border-primary";

export function InvoicesPage({
  posProfile,
  currency,
  paymentModes,
  heldInvoices,
  heldLoading,
  currentShiftAvailable = true,
  onBack,
  onRestoreHeld,
  onCheckoutHeld,
}: Props) {
  const [tab, setTab] = useState<InvoiceTab>(() => {
    if (typeof window === "undefined") return "history";
    const saved = window.localStorage.getItem(INVOICE_TAB_STORAGE_KEY);
    return ["history", "orders", "draft-orders", "queue", "issues"].includes(saved || "")
      ? (saved as InvoiceTab)
      : "history";
  });
  useEffect(() => {
    window.localStorage.setItem(INVOICE_TAB_STORAGE_KEY, tab);
  }, [tab]);
  const [filters, setFilters] = useState<Filters>(readInvoiceFilters);
  const [draftFilters, setDraftFilters] = useState<DraftFilters>(EMPTY_DRAFT_FILTERS);
  useEffect(() => {
    window.localStorage.setItem(INVOICE_FILTERS_STORAGE_KEY, JSON.stringify(filters));
  }, [filters]);
  const [start, setStart] = useState(0);
  const call = useFrappeGetCall<unknown>(
    vunaMethods.getInvoiceHistory,
    {
      pos_profile: posProfile,
      document_type: tab === "orders" ? "Order" : tab === "draft-orders" ? "Draft Order" : "Invoice",
      ...filters,
      current_shift: currentShiftAvailable ? filters.current_shift : "0",
      start,
      page_length: 50,
    },
    posProfile && (tab === "history" || tab === "orders" || tab === "draft-orders")
      ? ["vunapos_invoice_history", posProfile, tab, filters, start, currentShiftAvailable]
      : null,
  );
  let history: History | null = null;
  let error = call.error?.message || "";
  try {
    if (call.data) history = unwrapVunaResponse<History>(call.data);
  } catch (err) {
    error =
      err instanceof Error ? err.message : "Unable to load invoice history";
  }
  const update = (field: keyof Filters, value: string) => {
    setFilters((current) => ({ ...current, [field]: value }));
    setStart(0);
  };
  const clearFilters = () => {
    setFilters(EMPTY_INVOICE_FILTERS);
    setStart(0);
  };
  const invoiceQuery = draftFilters.invoice.trim().toLowerCase();
  const customerQuery = draftFilters.customer.trim().toLowerCase();
  const filteredHeldInvoices = (heldInvoices || []).filter((invoice) => {
    const matchesInvoice = invoice.name.toLowerCase().includes(invoiceQuery);
    const matchesCustomer = [invoice.customer, invoice.customer_name].some((value) =>
      (value || "").toLowerCase().includes(customerQuery)
    );
    const date = (invoice.posting_date || invoice.modified || "").slice(0, 10);
    const matchesFrom = !draftFilters.from_date || date >= draftFilters.from_date;
    const matchesTo = !draftFilters.to_date || date <= draftFilters.to_date;
    return matchesInvoice && matchesCustomer && matchesFrom && matchesTo;
  });
  const isOrderTab = tab === "orders" || tab === "draft-orders";
  const openDetails = (event: MouseEvent<HTMLElement>) => {
    const link = (event.target as HTMLElement).closest<HTMLAnchorElement>(
      'a[href^="/app/"]',
    );
    if (!link) return;
    event.preventDefault();
    const parts = link.pathname.split("/").filter(Boolean);
    const invoiceName = parts.pop() || "";
    const invoiceDoctype = link.pathname.includes("sales-order") ? "Sales Order" : undefined;
    navigateToInvoice(decodeURIComponent(invoiceName), invoiceDoctype);
  };

  return (
    <section
      onClick={openDetails}
      className="min-h-0 flex-1 overflow-y-auto border-t border-outline-variant bg-surface p-4 pb-[84px] lg:pb-4"
    >
      <div className="mx-auto flex w-full max-w-6xl flex-col gap-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="text-lg font-semibold">Sales History</h2>
            <p className="text-sm text-on-surface-variant">
              {tab === "orders"
                ? "Review submitted and cancelled Sales Orders."
                : tab === "draft-orders"
                  ? "Review Sales Orders awaiting workflow approval."
                : onRestoreHeld ? "Review completed sales and restore draft invoices." : "Review completed sales and draft invoices."}
            </p>
          </div>
          <Button onClick={onBack}>Back to POS</Button>
        </div>
        <div className="flex border-b border-outline-variant">
          <Tab active={tab === "history"} onClick={() => setTab("history")}>
            Sales Invoices
          </Tab>
          <Tab active={tab === "issues"} onClick={() => setTab("issues")}>
            Draft Invoices
          </Tab>
          <Tab active={tab === "orders"} onClick={() => setTab("orders")}>
            Sales Orders
          </Tab>
          <Tab active={tab === "draft-orders"} onClick={() => setTab("draft-orders")}>
            Draft Orders
          </Tab>
          <Tab active={tab === "queue"} onClick={() => setTab("queue")}>
            Checkout Queue
          </Tab>
        </div>
        {tab === "queue" ? (
          <CheckoutQueuePanel posProfile={posProfile} currency={currency} />
        ) : tab === "issues" ? (
          <>
            <div className="grid gap-3 rounded-lg border border-outline-variant p-4 sm:grid-cols-2 lg:grid-cols-4">
              <input className={fieldClass} placeholder="Invoice number" value={draftFilters.invoice} onChange={(event) => setDraftFilters((current) => ({ ...current, invoice: event.target.value }))} />
              <input className={fieldClass} placeholder="Customer ID or name" value={draftFilters.customer} onChange={(event) => setDraftFilters((current) => ({ ...current, customer: event.target.value }))} />
              <DateFilter label="From date" value={draftFilters.from_date} onChange={(value) => setDraftFilters((current) => ({ ...current, from_date: value }))} />
              <DateFilter label="To date" value={draftFilters.to_date} onChange={(value) => setDraftFilters((current) => ({ ...current, to_date: value }))} />
              <Button variant="ghost" onClick={() => setDraftFilters(EMPTY_DRAFT_FILTERS)}>Clear filters</Button>
            </div>
            <HeldInvoicesPanel
              currency={currency}
              heldInvoices={filteredHeldInvoices}
              isLoading={heldLoading}
              onEdit={onRestoreHeld}
              onCheckout={onCheckoutHeld}
            />
          </>
        ) : (
          <>
            <div className="grid gap-3 rounded-lg border border-outline-variant p-4 sm:grid-cols-2 lg:grid-cols-4">
              <input
                className={fieldClass}
                placeholder="Invoice number"
                value={filters.invoice}
                onChange={(event) => update("invoice", event.target.value)}
              />
              <input
                className={fieldClass}
                placeholder="Customer ID"
                value={filters.customer}
                onChange={(event) => update("customer", event.target.value)}
              />
              <DateFilter
                label="From date"
                value={filters.from_date}
                onChange={(value) => update("from_date", value)}
              />
              <DateFilter
                label="To date"
                value={filters.to_date}
                onChange={(value) => update("to_date", value)}
              />
              <select
                className={fieldClass}
                value={filters.status}
                onChange={(event) => update("status", event.target.value)}
              >
                <option value="">All statuses</option>
                {(isOrderTab
                  ? [
                      "Draft",
                      "To Deliver and Bill",
                      "To Deliver",
                      "To Bill",
                      "Completed",
                      "On Hold",
                      "Closed",
                      "Cancelled",
                    ]
                  : ["Paid", "Partly Paid", "Unpaid", "Overdue", "Credit Note", "Cancelled"]
                ).map((value) => (
                  <option key={value}>{value}</option>
                ))}
              </select>
              <select
                className={fieldClass}
                value={filters.payment_mode}
                onChange={(event) => update("payment_mode", event.target.value)}
              >
                <option value="">All payment modes</option>
                {paymentModes.map((row) => (
                  <option key={row.mode_of_payment}>
                    {row.mode_of_payment}
                  </option>
                ))}
              </select>
              <select
                className={fieldClass}
                value={filters.sale_type}
                onChange={(event) => update("sale_type", event.target.value)}
              >
                <option value="">All sale types</option>
                <option>Cash Sale</option>
                <option>Credit Sale</option>
              </select>
              {currentShiftAvailable ? <label className="flex items-center gap-2 text-sm">
                <input
                  type="checkbox"
                  checked={filters.current_shift === "1"}
                  onChange={(event) =>
                    update("current_shift", event.target.checked ? "1" : "0")
                  }
                />
                Current shift only
              </label> : null}
              <Button variant="ghost" onClick={clearFilters}>
                Clear filters
              </Button>
            </div>
            {error ? <Notice>{error}</Notice> : null}
            {history ? (
              <>
              <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
                <Summary
                    label={tab === "orders" || tab === "draft-orders" ? "Orders" : "Invoices"}
                    value={String(history.summary.invoice_count)}
                  />
                  <Summary
                    label="Gross sales"
                    value={money(history.summary.gross_sales, currency)}
                  />
                  <Summary
                    label="Returns"
                    value={money(history.summary.returns, currency)}
                  />
                  {!isOrderTab ? (
                    <Summary
                      label="Outstanding"
                      value={money(history.summary.outstanding, currency)}
                    />
                  ) : null}
                  <Summary
                    label="Credit sales"
                    value={money(history.summary.credit_sales, currency)}
                  />
                  {!isOrderTab ? (
                    <Summary
                      label="Credit outstanding"
                      value={money(history.summary.credit_outstanding, currency)}
                    />
                  ) : null}
                </div>
                <div className="h-[32rem] overflow-auto rounded-lg border border-outline-variant">
                  <table className="w-full min-w-[1050px] text-left text-sm">
                    <thead className="sticky top-0 z-10 bg-surface-container-low text-xs text-on-surface-variant">
                      <tr>
                        <th className="px-3 py-3">{tab === "orders" ? "Order" : "Invoice"}</th>
                        <th>Date / time</th>
                        <th>Customer</th>
                        <th>Cashier / shift</th>
                        <th>Items</th>
                        <th>Payment</th>
                        <th>Total</th>
                        {!isOrderTab ? <th>Outstanding</th> : null}
                        <th>Status</th>
                      </tr>
                    </thead>
                    <tbody>
                      {history.invoices.length ? (
                        history.invoices.map((row) => (
                          <tr
                            key={row.name}
                            className="h-16 cursor-pointer border-t border-outline-variant transition-colors hover:bg-surface-container-low focus-visible:bg-surface-container-low focus-visible:outline-none"
                            role="button"
                            tabIndex={0}
                            onClick={(event) => {
                              if ((event.target as HTMLElement).closest("a, button")) return;
                              navigateToInvoice(row.name, row.doctype);
                            }}
                            onKeyDown={(event) => {
                              if (event.key === "Enter" || event.key === " ") {
                                event.preventDefault();
                                navigateToInvoice(row.name, row.doctype);
                              }
                            }}
                          >
                            <td className="px-3 py-3">
                              <a
                                className="font-medium text-primary hover:underline"
                                  href={`/app/${row.doctype.toLowerCase().replaceAll(" ", "-")}/${encodeURIComponent(row.name)}`}
                                target="_blank"
                                rel="noreferrer"
                              >
                                {row.name}
                              </a>
                              {row.vunapos_credit_sale ? (
                                <span className="mt-1 block w-fit rounded-full bg-tertiary-container px-2 py-0.5 text-xs font-medium text-on-tertiary-container">
                                  Credit Sale
                                </span>
                              ) : null}
                            </td>
                            <td>
                              {formatDate(row.posting_date)}
                              <span className="block text-xs text-on-surface-variant">
                                {formatTime(
                                  row.posting_time,
                                )}
                              </span>
                              {row.vunapos_credit_sale && row.due_date ? (
                                <span className="block text-xs text-on-surface-variant">
                                  Due {formatDate(row.due_date)}
                                </span>
                              ) : null}
                            </td>
                            <td className="max-w-[16rem]">
                              <span className="block truncate" title={row.customer_name || row.customer}>
                                {row.customer_name || row.customer}
                              </span>
                              <span className="block truncate text-xs text-on-surface-variant" title={row.customer}>
                                {row.customer}
                              </span>
                            </td>
                            <td>
                              {row.vunapos_session_cashier || "-"}
                              <span className="block text-xs text-on-surface-variant">
                                {row.vunapos_opening_entry || "No shift"}
                              </span>
                            </td>
                            <td>{row.total_qty}</td>
                            <td>
                              {row.payments.length
                                ? row.payments.map((payment) => (
                                    <PaymentLine
                                      key={`${payment.mode_of_payment}-${payment.transaction_reference || payment.ke_payment_request || payment.amount}`}
                                      payment={payment}
                                      currency={row.currency || currency}
                                    />
                                  ))
                                : row.vunapos_credit_sale
                                  ? "No deposit"
                                  : "-"}
                            </td>
                            <td className="font-medium">
                              {money(row.grand_total, row.currency || currency)}
                            </td>
                            {!isOrderTab ? (
                              <td>
                                {money(
                                  row.outstanding_amount,
                                  row.currency || currency,
                                )}
                              </td>
                            ) : null}
                            <td>
                              <Status value={row.workflow_enabled && row.workflow_state ? row.workflow_state : row.status} workflow={Boolean(row.workflow_enabled && row.workflow_state)} />
                            </td>
                          </tr>
                        ))
                      ) : (
                        <tr>
                          <td
                            colSpan={isOrderTab ? 8 : 9}
                            className="p-8 text-center text-on-surface-variant"
                          >
                            No {tab === "orders" ? "orders" : "invoices"} match these filters.
                          </td>
                        </tr>
                      )}
                    </tbody>
                  </table>
                </div>
                <div className="flex justify-end gap-2">
                  <Button
                    variant="ghost"
                    disabled={!start}
                    onClick={() => setStart(Math.max(0, start - 50))}
                  >
                    Previous
                  </Button>
                  <Button
                    variant="ghost"
                    disabled={!history.has_more}
                    onClick={() => setStart(start + 50)}
                  >
                    Next
                  </Button>
                </div>
              </>
            ) : call.isLoading ? (
              <p className="py-12 text-center text-sm text-on-surface-variant">
                Loading invoice history...
              </p>
            ) : null}
          </>
        )}
      </div>
    </section>
  );
}

function Tab({
  active,
  onClick,
  children,
}: {
  active: boolean;
  onClick: () => void;
  children: ReactNode;
}) {
  return (
    <button
      className={`cursor-pointer px-5 py-3 text-sm font-medium transition-colors hover:text-primary ${active ? "border-b-2 border-primary text-primary" : "text-on-surface-variant"}`}
      onClick={onClick}
    >
      {children}
    </button>
  );
}
function DateFilter({
  label,
  value,
  onChange,
}: {
  label: string;
  value: string;
  onChange: (value: string) => void;
}) {
  return (
    <input
      className={fieldClass}
      type="date"
      aria-label={label}
      value={value}
      onChange={(event) => onChange(event.target.value)}
    />
  );
}
function Summary({ label, value }: { label: string; value: string }) {
  return (
    <div className="rounded-lg border border-outline-variant bg-surface-container-low p-4">
      <p className="text-xs text-on-surface-variant">{label}</p>
      <p className="mt-1 text-lg font-semibold">{value}</p>
    </div>
  );
}
function PaymentLine({
  payment,
  currency,
}: {
  payment: InvoicePayment;
  currency?: string;
}) {
  const reference = payment.transaction_reference || payment.ke_payment_request;
  return (
    <span className="block">
      {payment.mode_of_payment}: {money(payment.amount, currency)}
      {reference ? (
        <span className="block text-xs text-on-surface-variant">
          Ref {reference}
        </span>
      ) : null}
    </span>
  );
}
function Status({ value, workflow = false }: { value: string; workflow?: boolean }) {
  return (
    <span
      className={`inline-flex rounded-full px-2.5 py-1 text-xs font-semibold ${statusBadgeClass(value, workflow)}`}
    >
      {value}
    </span>
  );
}
function Notice({ children }: { children: ReactNode }) {
  return (
    <div className="rounded-md border border-error bg-error-container p-3 text-sm text-on-error-container">
      {children}
    </div>
  );
}
function money(value: number, currency?: string) {
  return new Intl.NumberFormat(undefined, {
    style: currency ? "currency" : "decimal",
    currency: currency || undefined,
  }).format(value);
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
