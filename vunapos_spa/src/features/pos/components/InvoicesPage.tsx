import { ScrollableTabs } from "../../../components/ui/ScrollableTabs";
import { useEffect, useRef, useState, type MouseEvent } from "react";
import { LoaderCircle, Pencil, ShoppingCart } from "lucide-react";
import { useFrappeGetCall } from "frappe-react-sdk";

import { Button } from "../../../components/ui/Button";
import { navigateToInvoice } from "../../../lib/stores/navigationStore";
import { unwrapVunaResponse, vunaMethods } from "../../../services/vunaApi";
import type { HeldInvoiceDTO, ModeOfPaymentDTO } from "../types";


import { CheckoutQueuePanel } from "./CheckoutQueuePanel";
import { SubmittedInvoiceHistory } from "./SubmittedInvoiceHistory";
import { useHistoryPages } from "../hooks/useHistoryPages";

type Props = {
  posProfile?: string;
  currency?: string;
  paymentModes: ModeOfPaymentDTO[];
  heldInvoices?: HeldInvoiceDTO[];
  heldLoading: boolean;
  currentShiftAvailable?: boolean;
  onBack: () => void;
  onRestoreHeld?: (invoice: HeldInvoiceDTO) => void | Promise<void>;
  onCheckoutHeld?: (invoice: HeldInvoiceDTO) => void | Promise<void>;
};
export type Filters = {
  search?: string;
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
export type HistoryInvoice = {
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
export type History = {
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
type InvoiceTab = "history" | "orders" | "queue" | "issues";
const INVOICE_TAB_STORAGE_KEY = "vunapos.invoices-tab";
const INVOICE_FILTERS_STORAGE_KEY = "vunapos.invoices-filters";
const EMPTY_INVOICE_FILTERS: Filters = { invoice: "", customer: "", from_date: "", to_date: "", status: "", payment_mode: "", sale_type: "", current_shift: "1" };
type DraftFilters = Filters;
const EMPTY_DRAFT_FILTERS: DraftFilters = { ...EMPTY_INVOICE_FILTERS, current_shift: "0" };
function readInvoiceFilters(): Filters {
  if (typeof window === "undefined") return EMPTY_INVOICE_FILTERS;
  try {
    const saved = JSON.parse(window.localStorage.getItem(INVOICE_FILTERS_STORAGE_KEY) || "null");
    const filters = saved && typeof saved === "object" ? { ...EMPTY_INVOICE_FILTERS, ...saved } : { ...EMPTY_INVOICE_FILTERS };
    // Restore the removed tab as the unified Orders view filtered to drafts.
    if (window.localStorage.getItem(INVOICE_TAB_STORAGE_KEY) === "draft-orders" && !filters.status) filters.status = "Draft";
    return filters;
  } catch { return EMPTY_INVOICE_FILTERS; }
}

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
    if (saved === "draft-orders") return "orders";
    return ["history", "orders", "queue", "issues"].includes(saved || "")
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
  const [searchVisible, setSearchVisible] = useState(true);
  const lastScroll = useRef(0);
  const [openingDraft, setOpeningDraft] = useState<string | null>(null);
  const openingRef = useRef(false);
  const openDraft = async (invoice: HeldInvoiceDTO, checkout: boolean) => {
    if (openingRef.current) return;
    openingRef.current = true;
    setOpeningDraft(invoice.name);
    try {
      await (checkout ? onCheckoutHeld?.(invoice) : onRestoreHeld?.(invoice));
    } finally {
      openingRef.current = false;
      setOpeningDraft(null);
    }
  };
  const selectTab = (next: InvoiceTab) => {
    if (next === tab) return;
    setSearchVisible(true);
    setTab(next);
    setStart(0);
    setFilters(current => ({ ...current, status: "", payment_mode: "", sale_type: "" }));
  };
  const historyDocumentType = tab === "orders" ? "All Orders" : "Invoice";
  const call = useFrappeGetCall<unknown>(
    vunaMethods.getInvoiceHistory,
    {
      pos_profile: posProfile,
      document_type: historyDocumentType,
      ...filters,
      search: filters.search,
      current_shift: currentShiftAvailable ? filters.current_shift : "0",
      start,
      page_length: 50,
    },
    posProfile && (tab === "history" || tab === "orders")
      ? ["vunapos_invoice_history", posProfile, historyDocumentType, filters, start, currentShiftAvailable]
      : null,
    {
      // Reuse recent requests when switching tabs; keep focus/reconnect refreshes.
      dedupingInterval: 30_000,
      focusThrottleInterval: 30_000,
    },
  );
  let history: History | null = null;
  let error = call.error?.message || "";
  try {
    if (call.data) history = unwrapVunaResponse<History>(call.data);
  } catch (err) {
    error =
      err instanceof Error ? err.message : "Unable to load invoice history";
  }
  const accumulated = useHistoryPages(JSON.stringify([posProfile, historyDocumentType, filters, currentShiftAvailable]), start, history);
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
    const date = (invoice.modified || invoice.posting_date || "").slice(0, 10);
    const matchesFrom = !draftFilters.from_date || date >= draftFilters.from_date;
    const matchesTo = !draftFilters.to_date || date <= draftFilters.to_date;
    return matchesInvoice && matchesCustomer && matchesFrom && matchesTo && [invoice.name, invoice.customer, invoice.customer_name].some(value => (value || "").toLowerCase().includes((draftFilters.search || "").trim().toLowerCase()));
  });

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
      onScroll={event => {
        const y = Math.max(0, event.currentTarget.scrollTop);
        if (Math.abs(y - lastScroll.current) < 8 && y > 16) return;
        const focused = document.activeElement?.closest("[data-history-search]");
        setSearchVisible(window.innerWidth >= 768 || !!focused || y < 64 || y < lastScroll.current);
        lastScroll.current = y;
      }}
      className={`min-h-0 flex-1 overflow-y-auto border-t border-outline-variant bg-surface p-4 pb-[84px] lg:pb-4 ${tab !== "queue" ? "retail-theme" : ""}`}
    >
      <div className="mx-auto flex w-full max-w-6xl flex-col gap-4">
        <div className="hidden flex-wrap items-center justify-between gap-3 md:flex">
          <div>
            <h2 className="text-lg font-semibold">Sales History</h2>
            <p className={`text-sm text-on-surface-variant ${tab !== "queue" ? "hidden" : ""}`}>
              {tab === "orders"
                ? "Review draft, submitted and cancelled Sales Orders."
                : onRestoreHeld ? "Review completed sales and restore draft invoices." : "Review completed sales and draft invoices."}
            </p>
          </div>
          <div className={tab !== "queue" ? "hidden sm:block" : undefined}><Button variant={tab !== "queue" ? "ghost" : "primary"} onClick={onBack}>Back to POS</Button></div>
        </div>
        <div className="sticky -top-4 z-30 bg-surface md:static">
          <ScrollableTabs label="Sales documents" active={tab} tabs={[
            { id: "history", label: "Sales Invoices" },
            { id: "issues", label: "Draft Invoices" },
            { id: "orders", label: "Sales Orders" },
            { id: "queue", label: "Checkout Queue" },
          ]} onSelect={key => selectTab(key as typeof tab)}/>
        </div>
        {tab === "queue" ? (
          <CheckoutQueuePanel posProfile={posProfile} currency={currency} />

        ) : tab === "issues" ? (
          <SubmittedInvoiceHistory key="draft-invoices"
            searchVisible={searchVisible}
            documentType="Draft Invoice" filters={draftFilters}
            update={(key, value) => setDraftFilters(current => ({ ...current, [key]: value }))}
            clearFilters={() => setDraftFilters(EMPTY_DRAFT_FILTERS)}
            paymentModes={[]} currentShiftAvailable={false}
            history={{ invoices: filteredHeldInvoices.map(invoice => ({
              name: invoice.name, doctype: invoice.doctype || "Sales Invoice",
              customer: invoice.customer || "", customer_name: invoice.customer_name,
              posting_date: (invoice.modified || invoice.posting_date || "").slice(0, 10),
              posting_time: invoice.modified, currency: invoice.currency,
              grand_total: invoice.total ?? invoice.rounded_total ?? invoice.grand_total ?? 0,
              paid_amount: 0, outstanding_amount: 0, total_qty: 0, docstatus: 0,
              status: "Draft", is_return: false, payments: [],
            })), has_more: false, summary: { invoice_count: filteredHeldInvoices.length,
              gross_sales: 0, returns_count: 0, returns: 0, net_sales: 0,
              outstanding: 0, credit_sales: 0, credit_outstanding: 0 } }}
            error="" loading={heldLoading} currency={currency} start={0} setStart={() => {}}
            renderActions={row => {
              const invoice = filteredHeldInvoices.find(item => item.name === row.name)!;
              return <div className="flex justify-end gap-2">
                {onRestoreHeld ? <Button disabled={!!openingDraft} aria-busy={openingDraft === invoice.name} variant="ghost" className="gap-2 border border-outline-variant max-lg:w-11 max-lg:p-0" aria-label={openingDraft === invoice.name ? `Opening ${invoice.name}` : `Edit ${invoice.name}`} title={openingDraft === invoice.name ? "Opening…" : "Edit"} onClick={() => void openDraft(invoice, false)}>{openingDraft === invoice.name ? <LoaderCircle size={18} className="animate-spin"/> : <Pencil size={18}/>}<span className="hidden lg:inline">{openingDraft === invoice.name ? "Opening…" : "Edit"}</span></Button> : null}
                {onCheckoutHeld ? <Button disabled={!!openingDraft} variant="tonal" className="gap-2 max-lg:w-11 max-lg:p-0" aria-label={`Checkout ${invoice.name}`} title="Checkout" onClick={() => void openDraft(invoice, true)}><ShoppingCart size={18}/><span className="hidden lg:inline">Checkout</span></Button> : null}
              </div>;
            }}
          />
        ) : (
          <SubmittedInvoiceHistory key={tab} filters={filters} update={update} clearFilters={clearFilters}
            searchVisible={searchVisible}
            documentType={tab === "orders" ? "Order" : "Invoice"}
            paymentModes={paymentModes} currentShiftAvailable={currentShiftAvailable}
            history={accumulated.data} error={error} loading={!error && (call.isLoading || accumulated.loadedStart !== start)} currency={currency}
            start={start} setStart={next => setStart(current => current === start ? next : current)} onRetry={() => void call.mutate()} />
        )}
      </div>
    </section>
  );
}
