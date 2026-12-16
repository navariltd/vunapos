import { useFrappeGetCall, useFrappePostCall } from "frappe-react-sdk";
import { useState, type ReactNode } from "react";
import {
  ArrowLeft,
  ChevronDown,
  CreditCard,
  Printer,
  RotateCcw,
  ShoppingCart,
  UserRound,
  X,
} from "lucide-react";

import { printHtml } from "../../../lib/printHtml";
import { Button } from "../../../components/ui/Button";
import { ConfirmDialog } from "../../../components/ui/ConfirmDialog";
import {
  navigateToCustomer,
  navigateToCustomerPayment,
  navigateToPosPage,
} from "../../../lib/stores/navigationStore";
import { applyWorkflowAction, unwrapVunaResponse, vunaMethods } from "../../../services/vunaApi";
import type { CustomerDTO, InvoiceDTO } from "../types";
import { statusBadgeClass } from "../utils";
import { useBootstrapData } from "../hooks/useBootstrapData";
import { InvoiceDocumentView } from "./InvoiceDocumentView";

export type Details = InvoiceDTO & {
  currency?: string;
  posting_time?: string;
  due_date?: string;
  status: string;
  workflow_enabled?: boolean;
  is_return: boolean;
  return_against?: string;
  pos_profile?: string;
  warehouse?: string;
  opening_entry?: string;
  cashier?: string;
  closing_entry?: string;
  can_edit?: boolean;
  returns: Array<{
    name: string;
    posting_date: string;
    grand_total: number;
    docstatus: number;
  }>;
  payment_entries: Array<{
    name: string;
    posting_date: string;
    mode_of_payment?: string;
    received_amount: number;
    allocated_amount: number;
    unallocated_amount: number;
    docstatus: number;
  }>;
};
type ReturnPreview = {
  invoice: string;
  currency?: string;
  items: Array<{
    row_name: string;
    item_code: string;
    item_name: string;
    uom?: string;
    sold_qty: number;
    returned_qty: number;
    returnable_qty: number;
    rate: number;
    return_amount: number;
  }>;
};
type Props = {
	invoice: string;
	invoiceDoctype?: string;
  posProfile?: string;
  allowReturns?: boolean;
  isOnline: boolean;
  onStartSale: (customer: CustomerDTO) => void;
  onEdit?: () => void;
  onCheckout?: () => void;
};

export function InvoiceDetailsPage({
	invoice,
	invoiceDoctype,
  posProfile,
  allowReturns = true,
  isOnline,
  onStartSale,
	onEdit,
  onCheckout,
}: Props) {
  const { data: bootstrap, isLoading: profileLoading } = useBootstrapData();
  const [returnOpen, setReturnOpen] = useState(false);
  const [returnQty, setReturnQty] = useState<Record<string, string>>({});
  const [returnReason, setReturnReason] = useState("");
  const [returnKey, setReturnKey] = useState("");
  const [returnError, setReturnError] = useState("");
  const [printError, setPrintError] = useState("");
  const [workflowError, setWorkflowError] = useState("");
  const [actionsOpen, setActionsOpen] = useState(false);
  const call = useFrappeGetCall<unknown>(
    vunaMethods.getInvoiceDetails,
    { pos_profile: posProfile, invoice_name: invoice, invoice_doctype: invoiceDoctype || undefined },
    posProfile ? ["vunapos_invoice_details", posProfile, invoiceDoctype, invoice] : null,
  );
  const printCall = useFrappePostCall(vunaMethods.renderInvoice);
  const previewCall = useFrappeGetCall<unknown>(
    vunaMethods.getReturnPreview,
    { pos_profile: posProfile, invoice_name: invoice },
    returnOpen && posProfile
      ? ["vunapos_return_preview", posProfile, invoice]
      : null,
  );
  const createReturnCall = useFrappePostCall(vunaMethods.createInvoiceReturn);
  const workflowActionsCall = useFrappeGetCall<unknown>(
    vunaMethods.getWorkflowActions,
    { doctype: invoiceDoctype || "Sales Invoice", docname: invoice, pos_profile: posProfile },
    posProfile ? ["vunapos_workflow_actions", posProfile, invoiceDoctype, invoice] : null,
  );
  const workflowActionCall = useFrappePostCall(vunaMethods.applyWorkflowAction);
  let details: Details | null = null;
  let parseError = "";
  try {
    if (call.data) details = unwrapVunaResponse<Details>(call.data);
  } catch (error) {
    parseError =
      error instanceof Error ? error.message : "Unable to load invoice";
  }
  let workflowActions: Array<{ action: string; next_state: string }> = [];
  try {
    if (workflowActionsCall.data) workflowActions = unwrapVunaResponse<Array<{ action: string; next_state: string }>>(workflowActionsCall.data);
  } catch {
    workflowActions = [];
  }
  async function runWorkflowAction(action: string) {
    setWorkflowError("");
    try {
      await applyWorkflowAction(workflowActionCall.call, {
        doctype: details?.doctype || invoiceDoctype || "Sales Invoice",
        docname: invoice,
        action,
        pos_profile: posProfile,
      });
      await call.mutate?.();
      await workflowActionsCall.mutate?.();
    } catch (error) {
      setWorkflowError(error instanceof Error ? error.message : "Unable to apply workflow action");
    }
  }
  async function printReceipt() {
    if (!details || profileLoading) return;
    try {
      const response = await printCall.call({
        invoice_doctype: details.doctype,
        invoice_name: details.name,
        print_format:
          bootstrap?.pos_profile === posProfile
            ? bootstrap?.print_format || undefined
            : undefined,
      });
      const payload = unwrapVunaResponse<{ html: string }>(response);
      printHtml(payload.html);
    } catch (error) {
      setPrintError(
        error instanceof Error ? error.message : "Unable to print receipt",
      );
    }
  }
  function openReturn() {
    setReturnQty({});
    setReturnReason("");
    setReturnError("");
    setReturnKey(
      globalThis.crypto?.randomUUID?.() || `${Date.now()}-${Math.random()}`,
    );
    setReturnOpen(true);
  }
  let preview: ReturnPreview | null = null;
  let previewError = "";
  try {
    if (previewCall.data)
      preview = unwrapVunaResponse<ReturnPreview>(previewCall.data);
  } catch (error) {
    previewError =
      error instanceof Error ? error.message : "Unable to prepare return";
  }
  const selected =
    preview?.items.flatMap((row) => {
      const qty = Number(returnQty[row.row_name] || 0);
      return qty > 0 ? [{ row_name: row.row_name, qty }] : [];
    }) || [];
  const estimatedCredit =
    preview?.items.reduce(
      (sum, row) => sum + Number(returnQty[row.row_name] || 0) * row.rate,
      0,
    ) || 0;
  async function submitReturn() {
    setReturnError("");
    try {
      const response = await createReturnCall.call({
        pos_profile: posProfile,
        invoice_name: invoice,
        items: selected,
        reason: returnReason,
        idempotency_key: returnKey,
      });
      const result = unwrapVunaResponse<{ invoice: InvoiceDTO }>(response);
      window.location.assign(
        `/vunapos/invoices/${encodeURIComponent(result.invoice.name)}`,
      );
    } catch (error) {
      setReturnError(
        error instanceof Error ? error.message : "Unable to create return",
      );
    }
  }
  if (call.isLoading)
    return (
      <section className="flex flex-1 items-center justify-center">
        <p className="text-sm text-on-surface-variant">Loading invoice...</p>
      </section>
    );
  if (!details || parseError || call.error)
    return (
      <section className="flex flex-1 items-center justify-center p-6">
        <div className="text-center">
          <p className="text-sm text-error">
            {parseError || call.error?.message || "Invoice not found"}
          </p>
          <Button
            className="mt-3"
            variant="ghost"
            onClick={() => navigateToPosPage("Invoices")}
          >
            Back to invoices
          </Button>
        </div>
      </section>
    );
  const total = details.totals.rounded_total || details.totals.grand_total || 0;
  return (
    <section className={details.doctype === "Sales Order" ? "min-h-0 flex-1 overflow-y-auto border-t border-outline-variant bg-surface p-4 pb-[84px] lg:pb-4" : "flex min-h-0 flex-1 flex-col overflow-hidden border-t border-outline-variant bg-surface"}>
      {details.doctype !== "Sales Order" ? <InvoiceDocumentView
        details={details} print={() => void printReceipt()} printing={Boolean(printCall.loading)} printDisabled={profileLoading}
        allowReturn={allowReturns && details.docstatus === 1 && !details.is_return} returnDisabled={!isOnline}
        onReturn={openReturn} onEdit={onEdit} onCheckout={onCheckout} onStartSale={onStartSale}
        error={workflowError} allowPayments={bootstrap?.allow_customer_payments !== false}
        workflow={workflowActions.length ? <div className="relative"><Button variant="outline" disabled={workflowActionCall.loading} onClick={() => setActionsOpen(!actionsOpen)} aria-expanded={actionsOpen}>Actions <ChevronDown className="ml-2 size-4"/></Button>{actionsOpen && <div className="absolute bottom-full right-0 z-30 mb-2 min-w-52 rounded-lg border border-outline-variant bg-surface p-2 shadow-lg">{workflowActions.map(transition => <Button key={transition.action} variant="ghost" className="w-full justify-start" disabled={workflowActionCall.loading} onClick={() => {setActionsOpen(false); void runWorkflowAction(transition.action);}}>{transition.action}</Button>)}</div>}</div> : null}
      /> : <>
      <div className="mx-auto flex max-w-6xl flex-col gap-4">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="flex gap-3">
            <button
              className="mt-1"
              onClick={() => navigateToPosPage("Invoices")}
              aria-label="Back"
            >
              <ArrowLeft className="size-5" />
            </button>
            <div>
              <div className="flex flex-wrap items-center gap-2">
                <h2 className="text-xl font-semibold">{details.name}</h2>
                {details.is_credit_sale ? (
                  <span className="rounded-full bg-tertiary-container px-2 py-1 text-xs font-medium text-on-tertiary-container">
                    Credit Sale
                  </span>
                ) : null}
              </div>
              <div className="mt-2">
                <span className={`inline-flex rounded-full px-2.5 py-1 text-sm font-semibold ${statusBadgeClass(details.workflow_enabled && details.workflow_state ? details.workflow_state : details.status, Boolean(details.workflow_enabled && details.workflow_state))}`}>
                  {details.workflow_enabled && details.workflow_state ? details.workflow_state : details.status}
                </span>
              </div>
              <p className="mt-2 text-sm text-on-surface-variant">
                {formatDate(details.posting_date)}{" "}
                {formatTime(details.posting_time || details.posting_date)}
                {details.is_credit_sale && details.due_date
                  ? ` · Due ${formatDate(details.due_date)}`
                  : ""}
              </p>
            </div>
          </div>
          <div className="flex flex-wrap gap-2">
            {details.docstatus === 0 && details.can_edit !== false && onEdit ? (
              <Button variant="secondary" onClick={onEdit} title="Edit draft">
                <span aria-hidden="true">✎</span>
                <span className="ml-2">Edit</span>
              </Button>
            ) : null}
            {details.docstatus === 0 && onCheckout ? (
              <Button variant="primary" onClick={onCheckout}>
                <ShoppingCart className="mr-2 size-4" />
                Checkout
              </Button>
            ) : null}
            {workflowActions.length ? (
              <div className="relative">
                <Button
                  variant="secondary"
                  className="bg-neutral-900 text-white hover:bg-neutral-800 hover:text-white dark:bg-neutral-800 dark:hover:bg-neutral-700"
                  disabled={workflowActionCall.loading}
                  onClick={() => setActionsOpen((open) => !open)}
                  aria-expanded={actionsOpen}
                >
                  Actions <ChevronDown className="ml-2 size-4" />
                </Button>
                {actionsOpen ? (
                  <div className="absolute right-0 z-20 mt-2 min-w-48 overflow-hidden rounded-lg border border-outline-variant bg-surface-container p-1.5 shadow-xl ring-1 ring-black/5 dark:ring-white/10">
                    {workflowActions.map((transition) => (
                      <button
                        key={transition.action}
                        className="block w-full rounded-md px-3 py-2.5 text-left text-sm text-on-surface transition-colors hover:bg-surface-container-high focus-visible:bg-surface-container-high focus-visible:outline-none"
                        onClick={() => {
                          setActionsOpen(false);
                          void runWorkflowAction(transition.action);
                        }}
                      >
                        {transition.action}
                      </button>
                    ))}
                  </div>
                ) : null}
              </div>
            ) : null}
            {allowReturns && details.doctype !== "Sales Order" && details.docstatus === 1 && !details.is_return ? (
              <Button
                variant="secondary"
                disabled={!isOnline}
                title={
                  isOnline
                    ? undefined
                    : "Returns require an internet connection"
                }
                onClick={openReturn}
              >
                <RotateCcw className="mr-2 size-4" />
                Return items
              </Button>
            ) : null}
            <Button variant="ghost" onClick={printReceipt} disabled={profileLoading}>
              <Printer className="mr-2 size-4" />
              Print receipt
            </Button>
            <a
              href={`/app/${details.doctype.toLowerCase().replaceAll(" ", "-")}/${encodeURIComponent(details.name)}`}
              target="_blank"
              rel="noreferrer"
            >
              <Button variant="ghost">Open in Desk</Button>
            </a>
          </div>
        </div>
        {workflowError ? (
          <p className="text-sm text-error">{workflowError}</p>
        ) : null}
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
          <Summary label="Grand total" value={money(total, details.currency)} />
          <Summary
            label="Paid"
            value={money(details.totals.paid_amount || 0, details.currency)}
          />
          {details.doctype !== "Sales Order" ? (
            <Summary
              label="Outstanding"
              value={money(
                details.totals.outstanding_amount || 0,
                details.currency,
              )}
            />
          ) : null}
          <Summary
            label="Items"
            value={String(
              details.items.reduce((sum, row) => sum + Number(row.qty), 0),
            )}
          />
        </div>
        <div className="grid gap-4 lg:grid-cols-2">
          <Card title="Customer">
            <p className="font-medium">
              {details.customer_name || details.customer}
            </p>
            <p className="text-sm text-on-surface-variant">
              {details.customer}
            </p>
            {details.is_credit_sale && details.doctype !== "Sales Order" ? (
              <div className="mt-3">
                <KeyValue label="Sale type" value="Credit Sale" />
                <KeyValue
                  label="Payment due"
                  value={formatDate(details.due_date)}
                />
                <KeyValue
                  label="Outstanding"
                  value={money(
                    details.totals.outstanding_amount || 0,
                    details.currency,
                  )}
                />
              </div>
            ) : null}
            <div className="mt-3 flex gap-2">
              <Button
                size="sm"
                variant="ghost"
                onClick={() => navigateToCustomer(details.customer || "")}
              >
                <UserRound className="mr-1 size-4" />
                Customer
              </Button>
              {details.doctype !== "Sales Order" ? <Button
                size="sm"
                variant="ghost"
                disabled={!Number(details.totals.outstanding_amount)}
                onClick={() =>
                  navigateToCustomerPayment(
                    details.customer || "",
                    details.name,
                  )
                }
              >
                <CreditCard className="mr-1 size-4" />
                Receive payment
              </Button> : null}
              <Button
                size="sm"
                onClick={() =>
                  onStartSale({
                    customer: details.customer || "",
                    customer_name:
                      details.customer_name || details.customer || "",
                  })
                }
              >
                <ShoppingCart className="mr-1 size-4" />
                New sale
              </Button>
            </div>
          </Card>
          <Card title="POS audit">
            <KeyValue label="Cashier" value={details.cashier} />
            <KeyValue label="POS Profile" value={details.pos_profile} />
            <KeyValue label="Opening Entry" value={details.opening_entry} />
            <KeyValue label="Closing Entry" value={details.closing_entry} />
            <KeyValue label="Warehouse" value={details.warehouse} />
          </Card>
        </div>
        <Card title="Items">
          <div className="overflow-x-auto">
            <table className="w-full min-w-[760px] text-left text-sm">
              <thead className="text-xs text-on-surface-variant">
                <tr>
                  <th className="py-2">Item</th>
                  <th>Qty</th>
                  <th>Rate</th>
                  <th>Amount</th>
                  <th>Batch</th>
                </tr>
              </thead>
              <tbody>
                {details.items.map((row) => (
                  <tr
                    key={row.row_name}
                    className="border-t border-outline-variant"
                  >
                    <td className="py-3">
                      <p className="font-medium">{row.item_name}</p>
                      <p className="text-xs text-on-surface-variant">
                        {row.item_code}
                      </p>
                    </td>
                    <td>
                      {row.qty} {row.uom || ""}
                    </td>
                    <td>{money(row.rate, details.currency)}</td>
                    <td>{money(row.amount, details.currency)}</td>
                    <td>
                      {row.batch_allocations
                        ?.map((batch) => `${batch.batch_no} (${batch.qty})`)
                        .join(", ") ||
                        row.batch_no ||
                        "-"}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </Card>
        <div className="grid gap-4 lg:grid-cols-2">
          <Card title="Checkout payments">
            {details.loyalty_points ? (
              <>
                <KeyValue
                  label="Loyalty points redeemed"
                  value={details.loyalty_points.toLocaleString()}
                />
                <KeyValue
                  label="Loyalty credit"
                  value={money(details.loyalty_amount || 0, details.currency)}
                />
              </>
            ) : null}
            {details.payments?.length ? (
              details.payments.map((row) => (
                <KeyValue
                  key={row.mode_of_payment}
                  label={row.mode_of_payment}
                  value={money(row.amount, details.currency)}
                />
              ))
            ) : (
              <p className="text-sm text-on-surface-variant">
                {details.loyalty_amount &&
                Number(details.loyalty_amount) >= total
                  ? "Paid fully with loyalty points."
                  : details.is_credit_sale
                    ? "No deposit was received at checkout."
                    : "No checkout payment rows."}
              </p>
            )}
          </Card>
          <Card title="Taxes and totals">
            {details.taxes?.map((row, index) => (
              <KeyValue
                key={`${row.account_head}-${index}`}
                label={row.description || row.account_head || "Tax"}
                value={money(row.tax_amount || 0, details.currency)}
              />
            ))}
            <KeyValue
              label="Net total"
              value={money(details.totals.net_total || 0, details.currency)}
            />
            <KeyValue
              label="Grand total"
              value={money(total, details.currency)}
            />
            {details.loyalty_amount ? (
              <KeyValue
                label="Loyalty redemption"
                value={`−${money(details.loyalty_amount, details.currency)}`}
              />
            ) : null}
          </Card>
        </div>
        <div className="grid gap-4 lg:grid-cols-2">
          <Card title="Linked Payment Entries">
            {details.payment_entries.length ? (
              details.payment_entries.map((row) => (
                <div
                  key={row.name}
                  className="border-t border-outline-variant py-2 first:border-0"
                >
                  <a
                    className="font-medium text-primary"
                    href={`/app/payment-entry/${encodeURIComponent(row.name)}`}
                    target="_blank"
                    rel="noreferrer"
                  >
                    {row.name}
                  </a>
                  <p className="text-xs text-on-surface-variant">
                    {formatDate(row.posting_date)} ·{" "}
                    {row.mode_of_payment || "Unspecified"} · Allocated{" "}
                    {money(row.allocated_amount, details.currency)}
                  </p>
                </div>
              ))
            ) : (
              <p className="text-sm text-on-surface-variant">
                No linked Payment Entries.
              </p>
            )}
          </Card>
          <Card title="Returns and credit notes">
            {details.returns.length ? (
              details.returns.map((row) => (
                <div
                  key={row.name}
                  className="border-t border-outline-variant py-2 first:border-0"
                >
                  <a
                    className="font-medium text-primary"
                    href={`/app/${details.doctype.toLowerCase().replaceAll(" ", "-")}/${encodeURIComponent(row.name)}`}
                    target="_blank"
                    rel="noreferrer"
                  >
                    {row.name}
                  </a>
                  <p className="text-xs text-on-surface-variant">
                    {formatDate(row.posting_date)} ·{" "}
                    {money(row.grand_total, details.currency)} ·{" "}
                    {row.docstatus === 2 ? "Cancelled" : "Submitted"}
                  </p>
                </div>
              ))
            ) : (
              <p className="text-sm text-on-surface-variant">
                No returns have been created.
              </p>
            )}
          </Card>
        </div>
      </div>
      </>}
      {returnOpen ? (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4">
          <div className="max-h-[90vh] w-full max-w-3xl overflow-y-auto rounded-xl bg-surface p-5 shadow-xl">
            <div className="flex items-start justify-between">
              <div>
                <h3 className="text-lg font-semibold">Return items</h3>
                <p className="text-sm text-on-surface-variant">
                  Create a credit note against {details.name}
                </p>
              </div>
              <button
                onClick={() => setReturnOpen(false)}
                aria-label="Close return dialog"
              >
                <X className="size-5" />
              </button>
            </div>
            {previewCall.isLoading ? (
              <p className="py-8 text-center text-sm">Preparing return...</p>
            ) : previewError || previewCall.error ? (
              <p className="mt-4 rounded-md bg-error-container p-3 text-sm text-on-error-container">
                {previewError || previewCall.error?.message}
              </p>
            ) : preview ? (
              <>
                <div className="mt-4 overflow-x-auto">
                  <table className="w-full min-w-[640px] text-left text-sm">
                    <thead className="text-xs text-on-surface-variant">
                      <tr>
                        <th className="py-2">Item</th>
                        <th>Sold</th>
                        <th>Already returned</th>
                        <th>Available</th>
                        <th className="w-32">Return qty</th>
                      </tr>
                    </thead>
                    <tbody>
                      {preview.items.map((row) => (
                        <tr
                          key={row.row_name}
                          className="border-t border-outline-variant"
                        >
                          <td className="py-3">
                            <p className="font-medium">{row.item_name}</p>
                            <p className="text-xs text-on-surface-variant">
                              {row.item_code}
                            </p>
                          </td>
                          <td>{row.sold_qty}</td>
                          <td>{row.returned_qty}</td>
                          <td>{row.returnable_qty}</td>
                          <td>
                            <input
                              className="h-10 w-28 rounded-md border border-outline-variant bg-surface px-3"
                              type="number"
                              min="0"
                              max={row.returnable_qty}
                              step="any"
                              disabled={!row.returnable_qty}
                              value={returnQty[row.row_name] || ""}
                              onChange={(event) =>
                                setReturnQty((current) => ({
                                  ...current,
                                  [row.row_name]: event.target.value,
                                }))
                              }
                            />
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
                <button
                  className="mt-2 text-sm font-medium text-primary"
                  onClick={() =>
                    setReturnQty(
                      Object.fromEntries(
                        preview.items
                          .filter((row) => row.returnable_qty > 0)
                          .map((row) => [
                            row.row_name,
                            String(row.returnable_qty),
                          ]),
                      ),
                    )
                  }
                >
                  Return all available items
                </button>
                <label className="mt-4 block text-sm font-medium">
                  Reason for return
                  <textarea
                    className="mt-1 min-h-20 w-full rounded-md border border-outline-variant bg-surface p-3 font-normal"
                    value={returnReason}
                    onChange={(event) => setReturnReason(event.target.value)}
                    placeholder="Damaged item, wrong product, customer return..."
                  />
                </label>
                <div className="mt-4 flex flex-wrap items-center justify-between gap-3 border-t border-outline-variant pt-4">
                  <div>
                    <p className="text-xs text-on-surface-variant">
                      Estimated return subtotal
                    </p>
                    <p className="font-semibold">
                      {money(estimatedCredit, preview.currency)}
                    </p>
                  </div>
                  <div className="flex gap-2">
                    <Button
                      variant="ghost"
                      onClick={() => setReturnOpen(false)}
                    >
                      Cancel
                    </Button>
                    <Button
                      disabled={
                        !selected.length ||
                        !returnReason.trim() ||
                        createReturnCall.loading
                      }
                      onClick={submitReturn}
                    >
                      {createReturnCall.loading
                        ? "Creating..."
                        : "Create credit note"}
                    </Button>
                  </div>
                </div>
                {returnError ? (
                  <p className="mt-3 rounded-md bg-error-container p-3 text-sm text-on-error-container">
                    {returnError}
                  </p>
                ) : null}
              </>
            ) : null}
          </div>
        </div>
      ) : null}
      <ConfirmDialog
        isOpen={Boolean(printError)}
        title="Unable to print receipt"
        description={printError}
        confirmLabel="Close"
        hideCancel
        onCancel={() => setPrintError("")}
        onConfirm={() => setPrintError("")}
      />
    </section>
  );
}

function Card({ title, children }: { title: string; children: ReactNode }) {
  return (
    <div className="rounded-lg border border-outline-variant p-4">
      <h3 className="mb-3 font-semibold">{title}</h3>
      {children}
    </div>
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
function KeyValue({
  label,
  value,
}: {
  label: string;
  value?: string | number | null;
}) {
  return (
    <div className="flex justify-between gap-3 border-t border-outline-variant py-2 text-sm first:border-0">
      <span className="text-on-surface-variant">{label}</span>
      <span className="text-right font-medium">{value || "-"}</span>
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
