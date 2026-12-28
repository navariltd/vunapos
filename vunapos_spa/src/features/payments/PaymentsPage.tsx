import { useUiFeedbackStore } from "../pos/stores/uiFeedbackStore";
import { MobileFieldLabel } from "../../components/ui/MobileFieldLabel";
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { useFrappeGetCall, useFrappePostCall } from "frappe-react-sdk";
import {
  CreditCard,
  CalendarDays,
  SlidersHorizontal,
  ChevronDown,
  Pencil,
} from "lucide-react";

import { HistoryDialog } from "../pos/components/SubmittedInvoiceHistory";
import { GatewayDialogFrame, GatewayMethodTabs, GatewayInteractionPanel, gatewayInputClass } from "../pos/components/GatewayDialogFrame";
import { Sheet } from "../../components/ui/Sheet";
import { statusBadgeClass } from "../pos/utils";
import { Button } from "../../components/ui/Button";
import { navigateToInvoice, navigateToPosPage } from "../../lib/stores/navigationStore";
import { unwrapVunaResponse, vunaMethods } from "../../services/vunaApi";
import { CustomerSelector } from "../pos/components/CustomerSelector";
import { ShiftMoneyInput } from "../pos/components/ShiftFrame";
import { useGatewayPaymentRealtime } from "../pos/hooks/useGatewayPaymentRealtime";
import type {
  CustomerDetailsDTO,
  CustomerDTO,
  GatewayPaymentLinkDTO,
  ModeOfPaymentDTO,
} from "../pos/types";

type Props = {
  allowHistory?: boolean;
  allowReceive?: boolean;
  allowReconciliation?: boolean;
  posProfile?: string;
  currency?: string;
  paymentModes: ModeOfPaymentDTO[];
  isOnline: boolean;
};
type Candidate = {
  name: string;
  reference_no?: string | null;
  posting_date: string;
  amount: number;
  currency?: string;
  outstanding_amount?: number;
  remarks?: string;
};
type Candidates = { payments: Candidate[]; invoices: Candidate[] };
type Allocation = {
  payment_entry: string;
  invoice: string;
  outstanding_amount?: number;
  allocated_amount: number;
  currency?: string;
};
type PaymentHistoryRow = Candidate & {
  customer: string;
  customer_name?: string;
  mode_of_payment?: string;
  received_amount: number;
  unallocated_amount: number;
  allocated_amount: number;
  reference_no?: string;
  remarks?: string;
  status: string;
  cashier?: string;
  receipt_type?: string;
  closing_entry?: string;
  references: Array<{
    reference_doctype: string;
    reference_name: string;
    allocated_amount: number;
  }>;
  gateway_links?: Array<{
    name: string;
    source_doctype: string;
    source_name: string;
    status: string;
    transaction_reference?: string | null;
  }>;
};
type HistoryFilters = {
  customer: string;
  from_date: string;
  to_date: string;
  mode_of_payment: string;
  reference: string;
  status: string;
  cashier: string;
};
type PaymentTab = "receive" | "reconcile" | "history";
const PAYMENT_TAB_STORAGE_KEY = "vunapos.payments-tab";
const PAYMENT_HISTORY_FILTERS_STORAGE_KEY = "vunapos.payment-history-filters";
const EMPTY_HISTORY_FILTERS: HistoryFilters = {
  customer: "",
  from_date: "",
  to_date: "",
  mode_of_payment: "",
  reference: "",
  status: "",
  cashier: "",
};
function readPaymentHistoryFilters(): HistoryFilters {
  if (typeof window === "undefined") return EMPTY_HISTORY_FILTERS;
  try {
    const saved = JSON.parse(
      window.localStorage.getItem(PAYMENT_HISTORY_FILTERS_STORAGE_KEY) ||
        "null",
    );
    return saved && typeof saved === "object"
      ? { ...EMPTY_HISTORY_FILTERS, ...saved }
      : EMPTY_HISTORY_FILTERS;
  } catch {
    return EMPTY_HISTORY_FILTERS;
  }
}
const fieldClass =
  "mt-1 w-full rounded-md border border-outline-variant bg-surface px-3 py-2 text-sm outline-none focus:border-primary";

export function PaymentsPage({
  allowHistory = true,
  allowReceive = true,
  allowReconciliation = true,
  posProfile,
  currency,
  paymentModes,
  isOnline,
}: Props) {
  const initial = useMemo(
    () => new URLSearchParams(window.location.search),
    [],
  );
  const availableTabs = useMemo(
    () =>
      [
        allowReceive ? "receive" : null,
        allowReconciliation ? "reconcile" : null,
        allowHistory ? "history" : null,
      ].filter(Boolean) as Array<"receive" | "reconcile" | "history">,
    [allowHistory, allowReceive, allowReconciliation],
  );
  const [tab, setTab] = useState<PaymentTab>(() => {
    if (typeof window !== "undefined") {
      const saved = window.localStorage.getItem(PAYMENT_TAB_STORAGE_KEY);
      if (saved === "receive" || saved === "reconcile" || saved === "history") {
        return saved;
      }
    }
    return availableTabs[0] || "receive";
  });
  const activeTab = availableTabs.includes(tab)
    ? tab
    : availableTabs[0] || "receive";
  // Keep the fallback selected if permissions later restore the previous tab.
  if (activeTab !== tab) setTab(activeTab);
  useEffect(() => {
    window.localStorage.setItem(PAYMENT_TAB_STORAGE_KEY, activeTab);
  }, [activeTab]);
  const [receiveParty, setReceiveParty] = useState<CustomerDTO | null>(() => {
    const customer = initial.get("customer");
    return customer ? { customer, customer_name: customer } : null;
  });
  const receiveCustomer = receiveParty?.customer || "";
  const [invoice, setInvoice] = useState(initial.get("invoice") || "");
  const [paymentFor, setPaymentFor] = useState<"customer" | "invoice">(
    initial.get("invoice") ? "invoice" : "customer",
  );
  const [amount, setAmount] = useState("");
  const [mode, setMode] = useState(
    paymentModes.find((row) => row.default)?.mode_of_payment ||
      paymentModes[0]?.mode_of_payment ||
      "",
  );
  const [referenceNo, setReferenceNo] = useState("");
  const [referenceDate, setReferenceDate] = useState(
    new Date().toISOString().slice(0, 10),
  );
  const [remarks, setRemarks] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [refreshVersion, setRefreshVersion] = useState(0);
  const showToast = useUiFeedbackStore(state => state.showToast);
  const idempotencyKey = useRef(crypto.randomUUID());
  const [gatewayPhone, setGatewayPhone] = useState("");
  const [gatewayReference, setGatewayReference] = useState("");
  const [gatewayLink, setGatewayLink] = useState<GatewayPaymentLinkDTO | null>(
    null,
  );
  const [gatewayError, setGatewayError] = useState<string | null>(null);
  const [gatewayBusy, setGatewayBusy] = useState<
    "stk" | "c2b" | "status" | "cancel" | null
  >(null);

  const [reconcileParty, setReconcileParty] = useState<CustomerDTO | null>(
    null,
  );
  const reconcileCustomer = reconcileParty?.customer || "";
  const [selectedPayments, setSelectedPayments] = useState<string[]>([]);
  const [selectedInvoices, setSelectedInvoices] = useState<string[]>([]);
  const selectionVersion = useRef(0);
  function invalidateAllocation() {
    selectionVersion.current++;
    setAllocationPreview([]);
  }
  function changeReconciliationCustomer(value: CustomerDTO | null) {
    if (value?.customer === reconcileParty?.customer) return;
    setReconcileParty(value);
    setExpandedLists({ payments: true, invoices: true });
    setSelectedPayments([]);
    setSelectedInvoices([]);
    invalidateAllocation();
  }
  const [allocationPreview, setAllocationPreview] = useState<Allocation[]>([]);
  const [expandedLists, setExpandedLists] = useState({ payments: true, invoices: true });
  const allocationReviewRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (allocationPreview.length) allocationReviewRef.current?.scrollIntoView?.({ block: "end", behavior: "smooth" });
  }, [allocationPreview]);
  const [historyFilters, setHistoryFilters] = useState<HistoryFilters>(
    readPaymentHistoryFilters,
  );
  useEffect(() => {
    window.localStorage.setItem(
      PAYMENT_HISTORY_FILTERS_STORAGE_KEY,
      JSON.stringify(historyFilters),
    );
  }, [historyFilters]);

  const receiveCall = useFrappePostCall(vunaMethods.receiveCustomerPayment);
  const initiateStkCall = useFrappePostCall(
    vunaMethods.initiateStkGatewayPayment,
  );
  const statusCall = useFrappePostCall(vunaMethods.getGatewayPaymentStatus);
  const cancelCall = useFrappePostCall(vunaMethods.cancelGatewayPaymentLink);
  const attachC2bCall = useFrappePostCall(vunaMethods.attachC2bGatewayPayment);
  const allocateCall = useFrappePostCall(vunaMethods.allocateCustomerPayments);
  const reconcileCall = useFrappePostCall(vunaMethods.reconcileCustomerPayment);
  const detailsCall = useFrappeGetCall<unknown>(
    vunaMethods.getCustomerDetails,
    { pos_profile: posProfile, customer: receiveCustomer },
    allowReceive && posProfile && receiveCustomer && isOnline
      ? ["vunapos_payment_customer", posProfile, receiveCustomer, refreshVersion]
      : null,
  );
  const candidatesCall = useFrappeGetCall<unknown>(
    vunaMethods.getReconciliationCandidates,
    { pos_profile: posProfile, customer: reconcileCustomer },
    allowReconciliation && posProfile && reconcileCustomer && isOnline
      ? [
          "vunapos_native_reconciliation",
          posProfile,
          reconcileCustomer,
          refreshVersion,
        ]
      : null,
  );
  const historyCall = useFrappeGetCall<unknown>(
    vunaMethods.getPaymentHistory,
    { pos_profile: posProfile, ...historyFilters },
    allowHistory && posProfile && isOnline && activeTab === "history"
      ? ["vunapos_payment_history", posProfile, historyFilters, refreshVersion]
      : null,
  );
  let details: CustomerDetailsDTO | null = null;
  let candidates: Candidates = { payments: [], invoices: [] };
  let loadError: string | null = null;
  let history: PaymentHistoryRow[] = [];
  try {
    if (detailsCall.data)
      details = unwrapVunaResponse<CustomerDetailsDTO>(detailsCall.data);
  } catch (err) {
    loadError = errorText(err);
  }
  try {
    if (candidatesCall.data)
      candidates = unwrapVunaResponse<Candidates>(candidatesCall.data);
  } catch (err) {
    loadError = errorText(err);
  }
  try {
    if (historyCall.data)
      history = unwrapVunaResponse<{ payments: PaymentHistoryRow[] }>(
        historyCall.data,
      ).payments;
  } catch (err) {
    loadError = errorText(err);
  }
  const outstanding =
    details?.invoices.filter(
      (row) => !row.is_return && row.outstanding_amount > 0,
    ) || [];
  const selectedOutstanding = outstanding.find(
    (row) => row.name === invoice,
  )?.outstanding_amount;
  const displayedAmount =
    amount ||
    (invoice && selectedOutstanding !== undefined
      ? String(selectedOutstanding)
      : "");
  const selectedMode = paymentModes.find((row) => row.mode_of_payment === mode);
  const requiresReference = Boolean(selectedMode?.requires_reference);
  const isGatewayMode = Boolean(selectedMode?.payment_gateway);
  const gatewayAmount = Number(displayedAmount);
  const gatewayLocked = Boolean(
    gatewayBusy ||
    (gatewayLink && !["Failed", "Cancelled"].includes(gatewayLink.status)),
  );
  const mutationLock = useRef(false);
  const receiveLock = useRef(false);
  const [receiveAttempted, setReceiveAttempted] = useState(false);
  const receiveForm = useRef<HTMLDivElement>(null);
  const amountIssue = receiveAttempted && !(Number(displayedAmount) > 0);
  const referenceIssue = receiveAttempted && !isGatewayMode && requiresReference && !referenceNo.trim();
  const dateIssue = receiveAttempted && !isGatewayMode && requiresReference && !referenceDate;

  useGatewayPaymentRealtime((event) => {
    setGatewayLink((current) =>
      current?.name === event.name ? event : current,
    );
  });

  const clearGatewayState = () => {
    setGatewayLink(null);
    setGatewayError(null);
    setGatewayBusy(null);
  };

  const gatewayAction = async (
    action: "stk" | "c2b" | "status" | "cancel",
    run: () => Promise<GatewayPaymentLinkDTO>,
  ) => {
    if (mutationLock.current) return;
    mutationLock.current = true;
    setGatewayBusy(action);
    setGatewayError(null);
    try {
      setGatewayLink(await run());
    } catch (err) {
      setGatewayError(errorText(err));
    } finally {
      setGatewayBusy(null);
      mutationLock.current = false;
    }
  };

  async function receive() {
    if (receiveLock.current || receiveCall.loading || !isOnline || gatewayBusy) return;
    setReceiveAttempted(true);
    if (!(Number(displayedAmount) > 0) || (!isGatewayMode && requiresReference && (!referenceNo.trim() || !referenceDate))) {
      requestAnimationFrame(() => {
        const first = receiveForm.current?.querySelector<HTMLElement>('[aria-invalid="true"]');
        first?.scrollIntoView?.({ block: "center" });
        first?.focus();
      });
    }
    setError(null);
    if (paymentFor === "invoice" && !invoice) {
      setError("Select an invoice before receiving payment.");
      return;
    }
    if (!allowReceive) {
      setError("Receiving customer payments is disabled for this POS Profile.");
      return;
    }
    if (
      !isOnline ||
      !receiveCustomer ||
      !mode ||
      !(Number(displayedAmount) > 0)
    ) {
      setError(
        "Select a customer, payment mode, and valid amount while online.",
      );
      return;
    }
    if (isGatewayMode && gatewayLink?.status !== "Paid") {
      setError(
        `${mode} requires a verified gateway payment before receiving money.`,
      );
      return;
    }
    if (
      !isGatewayMode &&
      requiresReference &&
      (!referenceNo.trim() || !referenceDate)
    ) {
      setError(
        "Reference No and Reference Date are required for bank payments.",
      );
      return;
    }
    try {
      receiveLock.current = true;
      const response = await receiveCall.call({
        pos_profile: posProfile,
        customer: receiveCustomer,
        amount: Number(displayedAmount),
        mode_of_payment: mode,
        sales_invoice: invoice || undefined,
        allocated_amount: invoice ? Number(displayedAmount) : undefined,
        reference_no: !isGatewayMode && referenceNo ? referenceNo : undefined,
        reference_date:
          !isGatewayMode && referenceNo ? referenceDate : undefined,
        remarks: remarks || undefined,
        idempotency_key: idempotencyKey.current,
        gateway_payment_link: isGatewayMode ? gatewayLink?.name : undefined,
      });
      const created = unwrapVunaResponse<{ name: string }>(response);
      showToast({ type: "info", message: `Payment Entry ${created.name} was submitted successfully.` });
      setRefreshVersion(version => version + 1);
      idempotencyKey.current = crypto.randomUUID();
      setAmount("");
      setReceiveAttempted(false);
      setInvoice("");
      setReferenceNo("");
      setRemarks("");
      setGatewayPhone("");
      setGatewayReference("");
      clearGatewayState();
      await detailsCall.mutate();
    } catch (err) {
      showToast({ type: "error", message: errorText(err) });
    } finally {
      receiveLock.current = false;
    }
  }

  async function allocate() {
    const version = selectionVersion.current;
    setError(null);
    setAllocationPreview([]);
    if (!allowReconciliation) {
      setError("Payment reconciliation is disabled for this POS Profile.");
      return;
    }
    if (
      !reconcileCustomer ||
      !selectedPayments.length ||
      !selectedInvoices.length
    ) {
      setError(
        "Select a customer, at least one payment, and at least one invoice.",
      );
      return;
    }
    try {
      const response = await allocateCall.call({
        pos_profile: posProfile,
        customer: reconcileCustomer,
        payment_entries: JSON.stringify(selectedPayments),
        invoices: JSON.stringify(selectedInvoices),
      });
      const preview = unwrapVunaResponse<{ allocations: Allocation[] }>(
        response,
      );
      if (version === selectionVersion.current) {
        setAllocationPreview(preview.allocations);
        if (preview.allocations.length) setExpandedLists({ payments: false, invoices: false });
      }
    } catch (err) {
      showToast({ type: "error", message: errorText(err) });
    }
  }

  const selectedPaymentAmount = candidates.payments
    .filter((row) => selectedPayments.includes(row.name))
    .reduce((sum, row) => sum + row.amount, 0);
  const selectedInvoiceAmount = candidates.invoices
    .filter((row) => selectedInvoices.includes(row.name))
    .reduce((sum, row) => sum + (row.outstanding_amount || 0), 0);
  const previewAmount = allocationPreview.reduce(
    (sum, row) => sum + row.allocated_amount,
    0,
  );

  async function reconcile() {
    setError(null);
    if (!allowReconciliation) {
      setError("Payment reconciliation is disabled for this POS Profile.");
      return;
    }
    if (!allocationPreview.length) {
      setError("Click Allocate and review the allocation first.");
      return;
    }
    try {
      const response = await reconcileCall.call({
        pos_profile: posProfile,
        customer: reconcileCustomer,
        payment_entries: JSON.stringify(selectedPayments),
        invoices: JSON.stringify(selectedInvoices),
      });
      const result = unwrapVunaResponse<{ allocated_amount: number }>(response);
      showToast({ type: "info", message: `Reconciled ${money(result.allocated_amount, currency)} successfully.` });
      setRefreshVersion(version => version + 1);
      setSelectedPayments([]);
      setSelectedInvoices([]);
      setAllocationPreview([]);
      setExpandedLists({ payments: true, invoices: true });
      await candidatesCall.mutate();
    } catch (err) {
      showToast({ type: "error", message: errorText(err) });
    }
  }

  return (
    <section className="retail-theme flex min-h-0 flex-1 flex-col overflow-hidden border-t border-outline-variant bg-surface p-4 pb-[84px] lg:pb-4">
      <div
        data-testid="payments-scroll-content"
        className="min-h-0 flex-1 overflow-y-auto pr-1"
      >
        <div className="mx-auto flex w-full min-w-0 max-w-5xl flex-col gap-4">
          <div className="hidden items-center justify-between gap-3 md:flex">
            <div>
              <h2 className="text-lg font-semibold">Payments</h2>
            </div>
            <Button variant="ghost" onClick={() => navigateToPosPage("Home")}>
              Back to POS
            </Button>
          </div>
          {availableTabs.length ? (
            <div aria-label="Payments tabs" className="sticky top-0 z-20 flex shrink-0 border-b border-outline-variant bg-surface">
              {allowReceive ? (
                <Tab
                  active={activeTab === "receive"}
                  onClick={() => setTab("receive")}
                >
                  Receive
                </Tab>
              ) : null}
              {allowReconciliation ? (
                <Tab
                  active={activeTab === "reconcile"}
                  onClick={() => setTab("reconcile")}
                >
                  Reconcile
                </Tab>
              ) : null}
              {allowHistory ? (
                <Tab
                  active={activeTab === "history"}
                  onClick={() => setTab("history")}
                >
                  History
                </Tab>
              ) : null}
            </div>
          ) : null}
          {!isOnline ? (
            <Notice error>
              Payments are online-only. Reconnect before continuing.
            </Notice>
          ) : null}
          {error || loadError ? (
            <Notice error><div className="flex items-start justify-between gap-3"><span>{error || loadError}</span>{error && <button aria-label="Dismiss payment error" className="min-h-11 min-w-11" onClick={() => setError(null)}>×</button>}</div></Notice>
          ) : null}
          {!availableTabs.length ? (
            <Notice error>
              All customer payment operations are disabled for this POS Profile.
            </Notice>
          ) : activeTab === "receive" && allowReceive ? (
            <div ref={receiveForm} className="mx-auto grid w-full max-w-[640px] gap-4 py-2">
              <fieldset
                disabled={gatewayLocked || receiveCall.loading}
                className="min-w-0"
              >
                <CustomerSelector
                  posProfile={posProfile}
                  allowCreate={false}
                  selectedCustomer={
                    details?.customer.customer === receiveCustomer
                      ? details.customer
                      : receiveParty
                  }
                  onSelect={(customer) => {
                    if (customer.customer !== receiveCustomer) setInvoice("");
                    setReceiveParty(customer);
                  }}
                  onClear={() => {
                    setReceiveParty(null);
                    setInvoice("");
                  }}
                />
              </fieldset>
              <label className="relative mt-2 block">
                <span className="absolute -top-2 left-3 z-10 bg-surface px-1 text-xs leading-4 text-on-surface-variant">
                  Payment for
                </span>
                <select
                  aria-label="Payment for"
                  className={fieldClass + " !mt-0 min-h-11 text-base"}
                  value={paymentFor}
                  disabled={
                    !receiveCustomer || gatewayLocked || receiveCall.loading
                  }
                  onChange={(event) => {
                    setPaymentFor(event.target.value as "customer" | "invoice");
                    setInvoice("");
                    setAmount("");
                    clearGatewayState();
                  }}
                >
                  <option value="customer">Customer</option>
                  <option value="invoice">Invoice</option>
                </select>
              </label>
              {paymentFor === "invoice" && (
                <label className="relative mt-2 block">
                  <span className="absolute -top-2 left-3 z-10 bg-surface px-1 text-xs leading-4 text-on-surface-variant">
                    Invoice
                  </span>
                  <select
                    aria-label="Invoice"
                    className={fieldClass + " !mt-0 min-h-11 text-base"}
                    value={invoice}
                    onChange={(event) => {
                      const next = event.target.value;
                      setInvoice(next);
                      setAmount(
                        next
                          ? String(
                              outstanding.find((row) => row.name === next)
                                ?.outstanding_amount || "",
                            )
                          : "",
                      );
                      clearGatewayState();
                    }}
                    disabled={
                      !receiveCustomer || gatewayLocked || receiveCall.loading
                    }
                  >
                    <option value="">Select invoice</option>
                    {outstanding.map((row) => (
                      <option key={row.name} value={row.name}>
                        {row.name} —{" "}
                        {money(row.outstanding_amount, row.currency)}
                      </option>
                    ))}
                  </select>
                  {!outstanding.length && (
                    <p className="mt-1 text-xs text-on-surface-variant">
                      No outstanding invoices available.
                    </p>
                  )}
                </label>
              )}
              <div className={`relative mt-2 [&_input]:text-base ${amountIssue ? "[&_label]:!border-error [&_label]:focus-within:!outline-error" : ""}`}>
                <span
                  aria-hidden="true"
                  className="pointer-events-none absolute -top-2 left-3 z-10 bg-surface px-1 text-xs leading-4 text-on-surface-variant"
                >
                  Amount to receive
                </span>
                <ShiftMoneyInput
                  fill
                  currency={currency}
                  aria-label={`Amount to receive${currency ? ` (${currency})` : ""}`}
                  aria-invalid={amountIssue || undefined}
                  aria-describedby={amountIssue ? "receive-amount-error" : undefined}
                  placeholder="0.00"
                  disabled={gatewayLocked || receiveCall.loading}
                  inputMode="decimal"
                  type="number"
                  min="0"
                  step="0.01"
                  value={displayedAmount}
                  onChange={(event) => {
                    setAmount(event.target.value);
                    clearGatewayState();
                  }}
                />
              </div>
              {amountIssue && <p id="receive-amount-error" role="alert" className="text-xs text-error">Enter an amount greater than zero.</p>}
              <MobileFieldLabel className="text-sm font-medium" label={<> Mode of Payment </>}>
              <select
                  className={fieldClass}
                  disabled={gatewayLocked || receiveCall.loading}
                  value={mode}
                  onChange={(event) => {
                    setMode(event.target.value);
                    clearGatewayState();
                  }}
                >
                  {paymentModes.map((row) => (
                    <option key={row.mode_of_payment}>
                      {row.mode_of_payment}
                    </option>
                  ))}
                </select>
              </MobileFieldLabel>
              {isGatewayMode ? (
                <ReceivePaymentGateway
                  disabled={paymentFor === "invoice" && !invoice}
                  amount={gatewayAmount}
                  busy={gatewayBusy}
                  currency={currency}
                  onAmountChange={(value) => {
                    if (!gatewayLocked) setAmount(value);
                  }}
                  error={gatewayError}
                  gatewayLink={gatewayLink}
                  mode={mode}
                  phone={gatewayPhone}
                  reference={gatewayReference}
                  onAttachC2b={() =>
                    void gatewayAction("c2b", async () =>
                      unwrapVunaResponse<GatewayPaymentLinkDTO>(
                        await attachC2bCall.call({
                          pos_profile: posProfile,
                          mode_of_payment: mode,
                          transaction_reference: gatewayReference,
                          amount: gatewayAmount,
                          customer: receiveCustomer,
                          currency,
                          idempotency_key: `${idempotencyKey.current}:${mode}:customer-payment:c2b:${gatewayReference}`,
                        }),
                      ),
                    )
                  }
                  onCancel={() =>
                    gatewayLink
                      ? void gatewayAction("cancel", async () =>
                          unwrapVunaResponse<GatewayPaymentLinkDTO>(
                            await cancelCall.call({
                              gateway_payment_link: gatewayLink.name,
                            }),
                          ),
                        )
                      : undefined
                  }
                  onCheckStatus={() =>
                    gatewayLink
                      ? void gatewayAction("status", async () =>
                          unwrapVunaResponse<GatewayPaymentLinkDTO>(
                            await statusCall.call({
                              gateway_payment_link: gatewayLink.name,
                            }),
                          ),
                        )
                      : undefined
                  }
                  onInitiateStk={() =>
                    void gatewayAction("stk", async () =>
                      unwrapVunaResponse<GatewayPaymentLinkDTO>(
                        await initiateStkCall.call({
                          pos_profile: posProfile,
                          mode_of_payment: mode,
                          amount: gatewayAmount,
                          phone_number: gatewayPhone,
                          customer: receiveCustomer,
                          currency,
                          account_reference: invoice || undefined,
                          idempotency_key: `${idempotencyKey.current}:${mode}:customer-payment:stk`,
                        }),
                      ),
                    )
                  }
                  onPhoneChange={setGatewayPhone}
                  onReferenceChange={setGatewayReference}
                />
              ) : (
                <>
                  <MobileFieldLabel className="text-sm font-medium" label={<> Reference No{requiresReference ? " *" : ""} </>}>
                  <input
                      className={fieldClass}
                      required={requiresReference}
                      aria-invalid={referenceIssue || undefined}
                      aria-describedby={referenceIssue ? "receive-reference-error" : undefined}
                      style={referenceIssue ? { borderColor: "var(--color-error)" } : undefined}
                      value={referenceNo}
                      onChange={(event) => setReferenceNo(event.target.value)}
                      placeholder={
                        requiresReference
                          ? "Required for bank payment"
                          : "Optional"
                      }
                    />
                  </MobileFieldLabel>
                  {referenceIssue && <p id="receive-reference-error" role="alert" className="text-xs text-error">Enter the payment reference number.</p>}
                  {requiresReference || referenceNo ? (
                    <MobileFieldLabel className="text-sm font-medium" label={<> Reference Date{requiresReference ? " *" : ""} </>}>
                    <input
                        className={fieldClass}
                        required={requiresReference}
                        type="date"
                        aria-invalid={dateIssue || undefined}
                        aria-describedby={dateIssue ? "receive-date-error" : undefined}
                        style={dateIssue ? { borderColor: "var(--color-error)" } : undefined}
                        value={referenceDate}
                        onChange={(event) =>
                          setReferenceDate(event.target.value)
                        }
                      />
                    </MobileFieldLabel>
                  ) : null}
                  {dateIssue && <p id="receive-date-error" role="alert" className="text-xs text-error">Select the reference date.</p>}
                </>
              )}
              <details>
                <summary className="min-h-11 cursor-pointer py-3 text-sm font-medium">
                  Add remarks
                </summary>
                <MobileFieldLabel className="text-sm font-medium" label={<> Remarks </>}>
                <textarea
                    className={fieldClass}
                    value={remarks}
                    onChange={(event) => setRemarks(event.target.value)}
                  />
                </MobileFieldLabel>
              </details>
            </div>
          ) : activeTab === "reconcile" && allowReconciliation ? (
            <div className="min-w-0 space-y-3 md:space-y-4">
              <fieldset
                disabled={reconcileCall.loading}
                className="min-w-0 w-full max-w-lg"
              >
                <CustomerSelector
                  posProfile={posProfile}
                  allowCreate={false}
                  selectedCustomer={reconcileParty}
                  onSelect={changeReconciliationCustomer}
                  onClear={() => changeReconciliationCustomer(null)}
                />
              </fieldset>
              <div className="grid gap-4 lg:grid-cols-2">
                <SelectionList
                  currency={currency}
                  disabled={reconcileCall.loading}
                  key={"payments:" + reconcileCustomer}
                  title="Unallocated payments"
                  expanded={expandedLists.payments}
                  onToggle={() => setExpandedLists((current) => ({ ...current, payments: !current.payments }))}
                  empty="No unallocated payments for this customer."
                  rows={candidates.payments}
                  selected={selectedPayments}
                  onChange={(names) => {
                    setSelectedPayments(names);
                    invalidateAllocation();
                  }}
                />
                <SelectionList
                  currency={currency}
                  disabled={reconcileCall.loading}
                  key={"invoices:" + reconcileCustomer}
                  title="Outstanding invoices"
                  expanded={expandedLists.invoices}
                  onToggle={() => setExpandedLists((current) => ({ ...current, invoices: !current.invoices }))}
                  empty="No outstanding invoices for this customer."
                  rows={candidates.invoices}
                  selected={selectedInvoices}
                  onChange={(names) => {
                    setSelectedInvoices(names);
                    invalidateAllocation();
                  }}
                  invoices
                />
              </div>
              <div className={allocationPreview.length ? "hidden" : "flex justify-end"}>
                <Button
                  disabled={
                    !isOnline ||
                    allocateCall.loading ||
                    reconcileCall.loading ||
                    !selectedPayments.length ||
                    !selectedInvoices.length
                  }
                  onClick={allocate}
                >
                  {allocateCall.loading ? "Allocating..." : "Allocate"}
                </Button>
              </div>
              {allocationPreview.length ? (
                <div ref={allocationReviewRef} className="flex scroll-mt-16 flex-col overflow-hidden rounded-lg border border-outline-variant">
                  <div className="flex items-center justify-between gap-2 px-3 py-1">
                    <span className="text-sm font-semibold">Review allocation</span>
                    <button aria-label="Change selection" title="Change selection" className="flex min-h-11 shrink-0 items-center justify-center gap-1 rounded-md px-2 text-primary hover:bg-primary/10 focus-visible:outline-2 focus-visible:outline-primary" disabled={reconcileCall.loading} onClick={() => {
                      invalidateAllocation();
                      setExpandedLists({ payments: true, invoices: true });
                    }}><Pencil className="size-3.5" aria-hidden="true" /><span className="text-xs">Edit</span></button>
                  </div>
                  <details className="order-2 border-t border-outline-variant px-3">
                    <summary className="flex min-h-11 cursor-pointer list-none items-center justify-between gap-2 text-xs text-on-surface-variant [&::-webkit-details-marker]:hidden">Balance details<ChevronDown className="size-4 in-open:rotate-180" aria-hidden="true" /></summary>
                  <dl className="grid gap-2 p-3 text-xs sm:grid-cols-2">
                    {[
                      [
                        "Unallocated after",
                        Math.max(0, selectedPaymentAmount - previewAmount),
                      ],
                      [
                        "Outstanding after",
                        Math.max(0, selectedInvoiceAmount - previewAmount),
                      ],
                    ].map(([label, value]) => (
                      <div
                        key={String(label)}
                        className="flex flex-wrap justify-between gap-2"
                      >
                        <dt className="text-on-surface-variant">{label}</dt>
                        <dd className="font-medium tabular-nums">
                          {money(Number(value), currency)}
                        </dd>
                      </div>
                    ))}
                  </dl>
                  <dl className="space-y-2 px-3 pb-3 text-xs">
                    {[...new Map(allocationPreview.map(row => [row.invoice, row])).values()].map(row => (
                      <div key={row.invoice} className="flex flex-wrap justify-between gap-2">
                        <dt className="min-w-0 break-words text-on-surface-variant">{row.invoice} · Outstanding</dt>
                        <dd className="tabular-nums">{row.outstanding_amount == null ? "—" : money(row.outstanding_amount, row.currency || currency)}</dd>
                      </div>
                    ))}
                  </dl>
                  </details>
                  <div className="min-w-0 overflow-x-auto overscroll-x-contain" tabIndex={0} role="region" aria-label="Allocation table">
                    <table
                      aria-label="Allocation preview"
                      className="w-full min-w-[520px] whitespace-nowrap text-left text-sm"
                    >
                      <thead className="border-t border-outline-variant text-xs text-on-surface-variant">
                        <tr>
                          <th scope="col" className="px-4 py-2">
                            Payment
                          </th>
                          <th scope="col" className="px-4 py-2">
                            Invoice
                          </th>
                          <th scope="col" className="px-4 py-2 text-right">
                            Allocated
                          </th>
                        </tr>
                      </thead>
                      <tbody>
                        {allocationPreview.map((row, index) => (
                          <tr
                            key={`${row.payment_entry}-${row.invoice}-${index}`}
                            className="border-t border-outline-variant"
                          >
                            <td className="px-4 py-3">{row.payment_entry}</td>
                            <td className="px-4 py-3">{row.invoice}</td>
                            <td className="px-4 py-3 text-right font-semibold tabular-nums">
                              {money(
                                row.allocated_amount,
                                row.currency || currency,
                              )}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                  <div className="order-3 flex justify-end border-t border-outline-variant p-3">
                    <Button
                      className="w-full md:w-auto"
                      disabled={!isOnline || reconcileCall.loading}
                      onClick={reconcile}
                    >
                      {reconcileCall.loading
                        ? "Reconciling..."
                        : `Reconcile ${money(
                            allocationPreview.reduce(
                              (sum, row) => sum + row.allocated_amount,
                              0,
                            ),
                            currency,
                          )}`}
                    </Button>
                  </div>
                </div>
              ) : null}
            </div>
          ) : allowHistory ? (
            <PaymentHistory
              rows={history}
              filters={historyFilters}
              setFilters={setHistoryFilters}
              paymentModes={paymentModes}
              currency={currency}
              loading={historyCall.isLoading}
            />
          ) : null}
        </div>
      </div>
      {activeTab === "receive" && allowReceive && (
        <div
          data-testid="receive-payment-footer"
          className="shrink-0 border-t border-outline-variant bg-surface pt-3"
        >
          <div className="mx-auto w-full max-w-[640px]">
            <Button
              className="min-h-11 w-full"
              disabled={
                !isOnline ||
                (paymentFor === "invoice" && !invoice) ||
                receiveCall.loading ||
                !receiveCustomer ||
                !!gatewayBusy ||
                (isGatewayMode && gatewayLink?.status !== "Paid")
              }
              onClick={receive}
            >
              <CreditCard className="mr-2 size-4" />
              {receiveCall.loading ? "Receiving…" : "Receive"}
            </Button>
          </div>
        </div>
      )}
    </section>
  );
}

export function ReceivePaymentGateway({
  disabled = false,
  amount,
  onAmountChange,
  busy,
  currency,
  error,
  gatewayLink,
  mode,
  phone,
  reference,
  onAttachC2b,
  onCancel,
  onCheckStatus,
  onInitiateStk,
  onPhoneChange,
  onReferenceChange,
}: {
  disabled?: boolean;
  amount: number;
  onAmountChange: (value: string) => void;
  busy: "stk" | "c2b" | "status" | "cancel" | null;
  currency?: string;
  error: string | null;
  gatewayLink: GatewayPaymentLinkDTO | null;
  mode: string;
  phone: string;
  reference: string;
  onAttachC2b: () => void;
  onCancel?: () => void;
  onCheckStatus?: () => void;
  onInitiateStk: () => void;
  onPhoneChange: (value: string) => void;
  onReferenceChange: (value: string) => void;
}) {
  const [open, setOpen] = useState(false);
  const [method, setMethod] = useState<"stk" | "c2b">("stk");
  const [attempted, setAttempted] = useState(false);
  const amountInput = useRef<HTMLInputElement>(null);
  const phoneInput = useRef<HTMLInputElement>(null);
  const referenceInput = useRef<HTMLInputElement>(null);
  const amountInvalid = attempted && !(Number.isFinite(amount) && amount > 0);
  const phoneInvalid = attempted && method === "stk" && !phone.trim();
  const referenceInvalid = attempted && method === "c2b" && !reference.trim();
  const paid = gatewayLink?.status === "Paid";
  const locked = Boolean(
    busy ||
    (gatewayLink && !["Failed", "Cancelled"].includes(gatewayLink.status)),
  );
  const pending = Boolean(
    gatewayLink &&
    !paid &&
    !["Failed", "Cancelled"].includes(gatewayLink.status),
  );
  const status = paid
    ? "Payment verified"
    : pending
      ? "Awaiting payment confirmation"
      : gatewayLink?.status || "Not verified";
  function submitGateway() {
    if (locked || disabled) return;
    setAttempted(true);
    if (!Number.isFinite(amount) || amount <= 0) { amountInput.current?.focus(); return; }
    if (method === "stk" && !phone.trim()) { phoneInput.current?.focus(); return; }
    if (method === "c2b" && !reference.trim()) { referenceInput.current?.focus(); return; }
    if (method === "stk") onInitiateStk(); else onAttachC2b();
  }
  return (
    <div className="space-y-3 border-y border-outline-variant py-4 text-sm">
      <div className="flex flex-wrap justify-between gap-2">
        <div>
          <h3 className="font-semibold">Gateway payment</h3>
          <p className="text-on-surface-variant">{mode}</p>
        </div>
        <p className="font-semibold tabular-nums">
          {money(gatewayLink?.amount || amount || 0, currency)}
        </p>
      </div>
      <p role="status">
        {status}
        {gatewayLink?.transaction_reference
          ? ` · ${gatewayLink.transaction_reference}`
          : ""}
      </p>
      <Button
        variant="outline"
        disabled={disabled}
        onClick={() => { setAttempted(false); setOpen(true); }}
      >
        {paid
          ? "View verification"
          : pending
            ? "Check payment"
            : "Verify payment"}
      </Button>
      {open && (
        <GatewayDialogFrame
          channel={mode}
          locked={Boolean(busy || pending)}
          onClose={() => setOpen(false)}
        >
          <div className="space-y-5 sm:space-y-6">
            {!locked && <GatewayMethodTabs value={method} onChange={value => { setAttempted(false); setMethod(value); }} />}
            <MobileFieldLabel className="block text-sm font-medium" label={<> Amount {currency && `(${currency})`} </>}>
            <input
                aria-label="Gateway payment amount"
                ref={amountInput}
                aria-invalid={amountInvalid || undefined}
                aria-describedby={amountInvalid ? "gateway-amount-error" : undefined}
                className={gatewayInputClass + (amountInvalid ? " !border-error" : "")}
                type="number"
                inputMode="decimal"
                value={amount || ""}
                disabled={locked}
                onChange={(event) => onAmountChange(event.target.value)}
              />
            </MobileFieldLabel>
            {amountInvalid && <p id="gateway-amount-error" role="alert" className="text-xs text-error">Enter an amount greater than zero.</p>}
            {locked ? (
              <div className="space-y-3" role="status">
                <h3 className="font-semibold">
                  {busy ? "Checking payment…" : status}
                </h3>
                {gatewayLink?.transaction_reference && (
                  <p>{gatewayLink.transaction_reference}</p>
                )}
                {pending && (
                  <p className="text-sm text-on-surface-variant">
                    Confirm the payment status before trying again. A delayed
                    response does not mean the customer was not charged.
                  </p>
                )}
              </div>
            ) : (
              <>
                {method === "stk" ? (
                  <GatewayInteractionPanel>
                    <MobileFieldLabel className="block text-sm font-medium" label={<> Customer phone number </>}>
                    <input
                        ref={phoneInput}
                        aria-label="Gateway customer phone number"
                        aria-invalid={phoneInvalid || undefined}
                        aria-describedby={phoneInvalid ? "gateway-phone-error" : undefined}
                        className={gatewayInputClass + (phoneInvalid ? " !border-error" : "")}
                        value={phone}
                        inputMode="tel"
                        onChange={(event) => onPhoneChange(event.target.value)}
                        placeholder="Phone number"
                      />
                    </MobileFieldLabel>
                    {phoneInvalid && <p id="gateway-phone-error" role="alert" className="text-xs text-error">Enter the customer phone number.</p>}
                    <Button
                      className="w-full"
                      disabled={locked || disabled}
                      onClick={submitGateway}
                    >
                      Send payment request
                    </Button>
                  </GatewayInteractionPanel>
                ) : (
                  <GatewayInteractionPanel>
                    <MobileFieldLabel className="block text-sm" label={<> Transaction reference </>}>
                    <input
                        ref={referenceInput}
                        aria-invalid={referenceInvalid || undefined}
                        aria-describedby={referenceInvalid ? "gateway-reference-error" : undefined}
                        className={gatewayInputClass + (referenceInvalid ? " !border-error" : "")}
                        value={reference}
                        onChange={(event) =>
                          onReferenceChange(event.target.value)
                        }
                        placeholder="C2B transaction reference"
                      />
                    </MobileFieldLabel>
                    {referenceInvalid && <p id="gateway-reference-error" role="alert" className="text-xs text-error">Enter the transaction reference.</p>}
                    <Button
                      className="w-full"
                      disabled={locked || disabled}
                      onClick={submitGateway}
                    >
                      Attach C2B
                    </Button>
                  </GatewayInteractionPanel>
                )}
              </>
            )}
            {error && (
              <p role="alert" className="text-sm text-error">
                {error}
              </p>
            )}
            {gatewayLink && !paid && (
              <div className="flex flex-wrap gap-2">
                <Button
                  variant="outline"
                  disabled={!!busy}
                  onClick={onCheckStatus}
                >
                  Check status
                </Button>
                <Button variant="ghost" disabled={!!busy} onClick={onCancel}>
                  Cancel payment
                </Button>
              </div>
            )}
            {paid && (
              <Button className="w-full" onClick={() => setOpen(false)}>
                Back to payment
              </Button>
            )}
          </div>
        </GatewayDialogFrame>
      )}
    </div>
  );
}

function PaymentHistory({
  rows,
  filters,
  setFilters,
  paymentModes,
  currency,
  loading,
}: {
  rows: PaymentHistoryRow[];
  filters: HistoryFilters;
  setFilters: (value: HistoryFilters) => void;
  paymentModes: ModeOfPaymentDTO[];
  currency?: string;
  loading: boolean;
}) {
  const [panel, setPanel] = useState<"filters" | "dates" | null>(null);
  const [draft, setDraft] = useState(filters);
  const closePanel = useCallback(() => setPanel(null), []);
  const openPanel = (value: "filters" | "dates") => { setDraft(filters); setPanel(value); };
  const [selected, setSelected] = useState<string | null>(null);
  const anchor = useRef<HTMLButtonElement>(null);
  const dateAnchor = useRef<HTMLButtonElement>(null);
  const update = (field: keyof HistoryFilters, value: string) =>
    setDraft(current => ({ ...current, [field]: value }));
  const record = rows.find((row) => row.name === selected);
  const badge = (row: PaymentHistoryRow) => (
    <span
      className={`inline-flex rounded-full px-2 py-1 text-xs ${statusBadgeClass(row.status)}`}
    >
      {row.status}
    </span>
  );
  const dates = (
    <div className="grid grid-cols-2 gap-3">
      <MobileFieldLabel className="text-sm" label={<> From </>}>
      <input
          className={fieldClass}
          type="date"
          aria-label="From date"
          value={draft.from_date}
          onChange={(event) => update("from_date", event.target.value)}
        />
      </MobileFieldLabel>
      <MobileFieldLabel className="text-sm" label={<> To </>}>
      <input
          className={fieldClass}
          type="date"
          aria-label="To date"
          value={draft.to_date}
          onChange={(event) => update("to_date", event.target.value)}
        />
      </MobileFieldLabel>
    </div>
  );
  return (
    <div className="space-y-4">
      <div className="flex gap-2">
        <input
          className={fieldClass + " min-w-0 flex-1"}
          aria-label="Customer ID"
          placeholder="Search by customer ID…"
          value={filters.customer}
          onChange={(event) => setFilters({ ...filters, customer: event.target.value })}
        />
        <button
          ref={dateAnchor}
          className="hidden min-h-11 items-center gap-2 rounded-lg border border-outline-variant px-3 text-sm sm:flex"
          onClick={() => openPanel("dates")}
        >
          <CalendarDays size={16} />
          Date range
        </button>
        <button
          ref={anchor}
          className="flex min-h-11 items-center gap-2 rounded-lg border border-outline-variant px-3 text-sm"
          aria-label="Payment filters"
          onClick={() => openPanel("filters")}
        >
          <SlidersHorizontal size={16} />
          <span className="hidden sm:inline">Filters</span>
          {Object.values(filters).filter(Boolean).length || ""}
        </button>
      </div>
      {panel && (
        <HistoryDialog
          title={panel === "dates" ? "Date range" : "Filters"}
          anchor={panel === "dates" ? dateAnchor : anchor}
          onClose={closePanel}
          onClear={() => setDraft(panel === "dates" ? { ...draft, from_date: "", to_date: "" } : EMPTY_HISTORY_FILTERS)}
        >
          <div className="space-y-4">
            {dates}
            {panel === "filters" && (
              <>
                <MobileFieldLabel className="block text-sm" label={<> Payment mode </>}>
                <select
                    className={fieldClass}
                    value={draft.mode_of_payment}
                    onChange={(event) =>
                      update("mode_of_payment", event.target.value)
                    }
                  >
                    <option value="">All payment modes</option>
                    {paymentModes.map((row) => (
                      <option key={row.mode_of_payment}>
                        {row.mode_of_payment}
                      </option>
                    ))}
                  </select>
                </MobileFieldLabel>
                <MobileFieldLabel className="block text-sm" label={<> External reference </>}>
                <input
                    className={fieldClass}
                    placeholder="External reference"
                    value={draft.reference}
                    onChange={(event) =>
                      update("reference", event.target.value)
                    }
                  />
                </MobileFieldLabel>
                <MobileFieldLabel className="block text-sm" label={<> Status </>}>
                <select
                    className={fieldClass}
                    value={draft.status}
                    onChange={(event) => update("status", event.target.value)}
                  >
                    <option value="">All statuses</option>
                    <option>Submitted</option>
                    <option>Cancelled</option>
                  </select>
                </MobileFieldLabel>
                <MobileFieldLabel className="block text-sm" label={<> Cashier email </>}>
                <input
                    className={fieldClass}
                    placeholder="Cashier email"
                    value={draft.cashier}
                    onChange={(event) => update("cashier", event.target.value)}
                  />
                </MobileFieldLabel>
              </>
            )}
            {draft.from_date && draft.to_date && draft.from_date > draft.to_date ? <p role="alert" className="text-sm text-error">From date must be on or before To date.</p> : null}
            <Button className="w-full" disabled={!!(draft.from_date && draft.to_date && draft.from_date > draft.to_date)} onClick={() => { setFilters(draft); setPanel(null); }}>
              Apply
            </Button>
          </div>
        </HistoryDialog>
      )}
      <p className="text-xs text-on-surface-variant">
        {loading ? "Loading payments…" : `${rows.length} payments`}
      </p>
      <table className="hidden w-full text-left text-sm md:table">
        <thead className="text-xs text-on-surface-variant">
          <tr>
            <th className="py-3">Customer / Payment</th>
            <th>Date / mode</th>
            <th className="text-right">Received</th>
            <th className="pl-4">Status</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((row) => (
            <tr key={row.name} className="border-t border-outline-variant">
              <td className="py-3">
                <button
                  className="min-h-11 text-left"
                  onClick={() => setSelected(row.name)}
                >
                  <span className="block break-words font-medium">
                    {row.customer_name || row.customer}
                  </span>
                  <span className="text-xs text-on-surface-variant">
                    {row.name}
                  </span>
                </button>
              </td>
              <td>
                {formatDate(row.posting_date)}
                <span className="block text-xs text-on-surface-variant">
                  {row.mode_of_payment || "—"}
                </span>
              </td>
              <td className="text-right font-semibold tabular-nums">
                {money(row.received_amount, row.currency || currency)}
              </td>
              <td className="pl-4">{badge(row)}</td>
            </tr>
          ))}
        </tbody>
      </table>
      <div className="divide-y divide-outline-variant md:hidden">
        {rows.map((row) => (
          <button
            key={row.name}
            className="block w-full space-y-2 py-4 text-left"
            onClick={() => setSelected(row.name)}
          >
            <span className="flex justify-between gap-3">
              <span className="min-w-0 break-words text-sm font-medium">
                {row.customer_name || row.customer}
              </span>
              <span className="shrink-0 text-sm font-semibold tabular-nums">
                {money(row.received_amount, row.currency || currency)}
              </span>
            </span>
            <span className="block break-all text-xs text-on-surface-variant">
              {row.name}
            </span>
            <span className="flex flex-wrap items-center justify-between gap-2 text-xs text-on-surface-variant">
              <span>
                {formatDate(row.posting_date)} · {row.mode_of_payment || "—"}
              </span>
              {badge(row)}
            </span>
          </button>
        ))}
      </div>
      {!loading && !rows.length && (
        <p className="py-8 text-center text-sm text-on-surface-variant">
          No customer payments match these filters.
        </p>
      )}
      <Sheet
        isOpen={!!selected}
        title={record?.name || "Payment unavailable"}
        onClose={() => setSelected(null)}
      >
        {record ? (
          <div className="space-y-5">
            {badge(record)}
            <div>
              <p className="text-xs text-on-surface-variant">Received</p>
              <p className="text-2xl font-semibold tabular-nums">
                {money(record.received_amount, record.currency || currency)}
              </p>
            </div>
            <dl className="space-y-3 text-sm">
              {[
                ["Customer", record.customer_name || record.customer],
                ["Customer ID", record.customer],
                ["Date", formatDate(record.posting_date)],
                ["Payment mode", record.mode_of_payment],
                ["External reference", record.reference_no],
                ["Allocated", money(record.allocated_amount, currency)],
                ["Unallocated", money(record.unallocated_amount, currency)],
                ["Cashier", record.cashier],
                ["Closing Entry", record.closing_entry],
                ["Receipt type", record.receipt_type],
                ["Remarks", record.remarks],
              ].map(([label, value]) => (
                <div
                  key={label}
                  className="flex flex-wrap justify-between gap-2 border-b border-outline-variant pb-2"
                >
                  <dt className="text-on-surface-variant">{label}</dt>
                  <dd className="break-all text-right tabular-nums">
                    {value || "—"}
                  </dd>
                </div>
              ))}
            </dl>
            <h3 className="font-semibold">Allocations</h3>
            {record.references.length ? (
              record.references.map((ref) => (
                <a
                  key={ref.reference_name}
                  className="block break-all text-sm text-primary"
                  href={["Sales Invoice", "POS Invoice", "Sales Order"].includes(ref.reference_doctype) ? `/vunapos/invoices/${ref.reference_doctype === "Sales Order" ? "order/" : ""}${encodeURIComponent(ref.reference_name)}` : `/app/${ref.reference_doctype.toLowerCase().replaceAll(" ", "-")}/${encodeURIComponent(ref.reference_name)}`}
                  onClick={event => {
                    if (["Sales Invoice", "POS Invoice", "Sales Order"].includes(ref.reference_doctype) && !event.ctrlKey && !event.metaKey && !event.shiftKey && !event.altKey) {
                      event.preventDefault();
                      navigateToInvoice(ref.reference_name, ref.reference_doctype);
                    }
                  }}
                  target={["Sales Invoice", "POS Invoice", "Sales Order"].includes(ref.reference_doctype) ? undefined : "_blank"}
                  rel="noreferrer"
                >
                  {ref.reference_name} · {money(ref.allocated_amount, currency)}
                </a>
              ))
            ) : (
              <p className="text-sm">No allocations.</p>
            )}
            {record.gateway_links?.map((link) => (
              <a
                key={link.name}
                className="block break-all text-sm text-primary"
                href={`/app/vunapos-gateway-payment-link/${encodeURIComponent(link.name)}`}
                target="_blank"
                rel="noreferrer"
              >
                {link.source_doctype} ·{" "}
                {link.transaction_reference || link.source_name} · {link.status}
              </a>
            ))}
            <a
              className="inline-flex min-h-11 items-center text-sm text-primary"
              href={`/app/payment-entry/${encodeURIComponent(record.name)}`}
              target="_blank"
              rel="noreferrer"
            >
              Open in Desk
            </a>
          </div>
        ) : (
          <p>This payment is not available in the current results.</p>
        )}
      </Sheet>
    </div>
  );
}

function SelectionList({
  title,
  expanded,
  onToggle,
  empty,
  rows,
  selected,
  onChange,
  invoices = false,
  currency,
  disabled = false,
}: {
  title: string;
  expanded: boolean;
  onToggle: () => void;
  empty: string;
  rows: Candidate[];
  selected: string[];
  onChange: (names: string[]) => void;
  invoices?: boolean;
  currency?: string;
  disabled?: boolean;
}) {
  const [query, setQuery] = useState("");
  const [fromDate, setFromDate] = useState("");
  const [toDate, setToDate] = useState("");
  const [applied, setApplied] = useState({ query: "", fromDate: "", toDate: "" });
  const [filtersOpen, setFiltersOpen] = useState(false);
  const filterAnchor = useRef<HTMLButtonElement>(null);
  const closeFilters = useCallback(() => setFiltersOpen(false), []);
  const filterCount = Number(Boolean(applied.query.trim())) + Number(Boolean(applied.fromDate || applied.toDate));
  const invalidDates = Boolean(fromDate && toDate && fromDate > toDate);
  const selectedTotal = rows
    .filter((row) => selected.includes(row.name))
    .reduce(
      (sum, row) => sum + (invoices ? row.outstanding_amount || 0 : row.amount),
      0,
    );
  const term = applied.query.trim().toLowerCase();
  const visible = rows.filter((row) => {
    const date = row.posting_date?.slice(0, 10);
    return (row.name.toLowerCase().includes(term) || (!invoices && (row.reference_no || "").toLowerCase().includes(term)))
      && (!applied.fromDate || Boolean(date && date >= applied.fromDate))
      && (!applied.toDate || Boolean(date && date <= applied.toDate));
  });
  const visibleNames = new Set(visible.map((row) => row.name));
  const picked = selected.filter((name) => visibleNames.has(name)).length;
  const all = picked > 0 && picked === visibleNames.size;
  const noun = invoices ? "invoices" : "payments";
  const searchLabel = invoices
    ? "Search by invoice number"
    : "Search by payment number";
  return (
    <div className="min-w-0">
      <div className="flex items-center gap-2">
      <button
        className="flex min-h-11 min-w-0 flex-1 items-center justify-between gap-2 py-1 text-left"
        onClick={onToggle}
        aria-label={title}
        aria-expanded={expanded}
      >
        <span className="min-w-0">
          <span className="block text-sm font-semibold md:text-base">{title}</span>
          <span className="block text-xs tabular-nums text-on-surface-variant">
            {selected.length} selected · {money(selectedTotal, currency || rows[0]?.currency)}
          </span>
        </span>
        <ChevronDown className={`size-4 shrink-0 transition-transform ${expanded ? "rotate-180" : ""}`} />
      </button>
      <button ref={filterAnchor} aria-label={`Filter ${noun}`} title={`Filter ${noun}`} aria-expanded={filtersOpen} onClick={() => { setQuery(applied.query); setFromDate(applied.fromDate); setToDate(applied.toDate); setFiltersOpen(true); }}
        className={`flex min-h-11 min-w-11 items-center justify-center gap-1 rounded-md border border-outline-variant ${filterCount ? "bg-primary/10 text-primary" : "text-on-surface-variant"}`}>
        <SlidersHorizontal className="size-4" aria-hidden="true" />
        {filterCount > 0 && <span className="text-xs">{filterCount}</span>}
      </button>
      </div>
      {filtersOpen && (
        <HistoryDialog title={`Filter ${noun}`} anchor={filterAnchor} onClose={closeFilters} onClear={() => { setQuery(""); setFromDate(""); setToDate(""); }}>
          <div className="space-y-4">
            <MobileFieldLabel label={invoices ? "Invoice no." : "Reference/cheque no."}>
              <input type="search" className={fieldClass} aria-label={searchLabel} placeholder={invoices ? "Invoice no." : "Payment no. or reference/cheque no."} value={query} onChange={event => setQuery(event.target.value)} />
            </MobileFieldLabel>
            <div className="grid grid-cols-2 gap-3">
              <MobileFieldLabel label="From date"><input type="date" className={fieldClass} aria-label={`From date for ${noun}`} max={toDate || undefined} value={fromDate} onChange={event => setFromDate(event.target.value)} /></MobileFieldLabel>
              <MobileFieldLabel label="To date"><input type="date" className={fieldClass} aria-label={`To date for ${noun}`} min={fromDate || undefined} value={toDate} onChange={event => setToDate(event.target.value)} /></MobileFieldLabel>
            </div>
            {invalidDates && <p role="alert" className="text-sm text-error">From date must be on or before To date.</p>}
            <p className="text-xs text-on-surface-variant">{visible.length} matching {noun}</p>
            <Button className="w-full" disabled={invalidDates} onClick={() => { setApplied({ query, fromDate, toDate }); setFiltersOpen(false); }}>Apply</Button>
          </div>
        </HistoryDialog>
      )}
      <div className={expanded ? "" : "hidden"}>
        <div className="flex items-center justify-between gap-2 text-sm">
          <label className="flex min-h-11 items-center gap-2 text-xs md:text-sm">
            <input
              type="checkbox"
              className="accent-primary"
              aria-label={`Select all ${filterCount ? "matching " : ""}${noun}`}
              checked={all}
              disabled={disabled || !visible.length}
              ref={(input) => {
                if (input) input.indeterminate = picked > 0 && !all;
              }}
              onChange={() =>
                onChange(
                  all
                    ? selected.filter((name) => !visibleNames.has(name))
                    : [...new Set([...selected, ...visibleNames])],
                )
              }
            />
            Select
          </label>
        </div>
        <div className="max-h-60 overflow-y-auto overscroll-contain border-y border-outline-variant lg:max-h-80">
          {visible.length ? (
            visible.map((row) => (
              <label
                key={row.name}
                className={`flex min-h-11 cursor-pointer items-center gap-3 border-t border-outline-variant px-1 py-2 first:border-t-0 hover:bg-surface-container-low ${selected.includes(row.name) ? "bg-primary-container/20" : ""}`}
              >
                <input
                  type="checkbox"
                  className="accent-primary"
                  disabled={disabled}
                  checked={selected.includes(row.name)}
                  onChange={() => toggle(row.name, selected, onChange)}
                />
                <span className="min-w-0 break-words text-sm">
                  <strong className="font-medium">{row.name}</strong>
                  {!invoices && row.reference_no && <span className="block text-xs text-on-surface-variant">Ref: {row.reference_no}</span>}
                  <span className="block text-xs tabular-nums text-on-surface-variant">
                    {formatDate(row.posting_date)} ·{" "}
                    {invoices ? "Outstanding" : "Available"}{" "}
                    {money(
                      invoices ? row.outstanding_amount || 0 : row.amount,
                      row.currency,
                    )}
                  </span>
                </span>
              </label>
            ))
          ) : (
            <p className="p-4 text-sm text-on-surface-variant">
              {rows.length ? `No matching ${noun} in this list.` : empty}
            </p>
          )}
        </div>
      </div>
    </div>
  );
}

function Tab({
  active,
  onClick,
  children,
}: {
  active: boolean;
  onClick: () => void;
  children: string;
}) {
  return (
    <button
      className={`px-5 py-3 text-sm font-medium ${active ? "border-b-2 border-primary text-primary" : "text-on-surface-variant"}`}
      onClick={onClick}
    >
      {children}
    </button>
  );
}
function Notice({
  error = false,
  children,
}: {
  error?: boolean;
  children: ReactNode;
}) {
  return (
    <div
      className={`rounded-md border p-3 text-sm ${error ? "border-error bg-error-container text-on-error-container" : "border-secondary bg-secondary-container text-on-secondary-container"}`}
    >
      {children}
    </div>
  );
}
function toggle(
  value: string,
  selected: string[],
  setSelected: (values: string[]) => void,
) {
  setSelected(
    selected.includes(value)
      ? selected.filter((row) => row !== value)
      : [...selected, value],
  );
}
function money(value: number, currency?: string | null) {
  return new Intl.NumberFormat(undefined, {
    style: currency ? "currency" : "decimal",
    currency: currency || undefined,
  }).format(value);
}
function errorText(error: unknown) {
  return error instanceof Error ? error.message : "Payment operation failed";
}
function formatDate(value?: string) {
  if (!value) return "-";
  const date = value.split(" ")[0];
  const [year, month, day] = date.split("-");
  return year && month && day ? `${day}/${month}/${year}` : date;
}
