import { MobileFieldLabel } from "../../../components/ui/MobileFieldLabel";
import { useFrappeGetCall, useFrappePostCall } from "frappe-react-sdk";
import { useState } from "react";
import { ChevronDown, X } from "lucide-react";

import { printHtml } from "../../../lib/printHtml";
import { Button } from "../../../components/ui/Button";
import { ConfirmDialog } from "../../../components/ui/ConfirmDialog";
import { navigateToPosPage } from "../../../lib/stores/navigationStore";
import {
  applyWorkflowAction,
  unwrapVunaResponse,
  vunaMethods,
} from "../../../services/vunaApi";
import type { CustomerDTO, InvoiceDTO } from "../types";
import { useBootstrapData } from "../hooks/useBootstrapData";
import { InvoiceDocumentView } from "./InvoiceDocumentView";
import { ReturnRequests } from "../../returns/ReturnRequests";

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
    {
      pos_profile: posProfile,
      invoice_name: invoice,
      invoice_doctype: invoiceDoctype || undefined,
    },
    posProfile
      ? ["vunapos_invoice_details", posProfile, invoiceDoctype, invoice]
      : null,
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
    {
      doctype: invoiceDoctype || "Sales Invoice",
      docname: invoice,
      pos_profile: posProfile,
    },
    posProfile
      ? ["vunapos_workflow_actions", posProfile, invoiceDoctype, invoice]
      : null,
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
    if (workflowActionsCall.data)
      workflowActions = unwrapVunaResponse<
        Array<{ action: string; next_state: string }>
      >(workflowActionsCall.data);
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
      setWorkflowError(
        error instanceof Error
          ? error.message
          : "Unable to apply workflow action",
      );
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
  return (
    <section className="flex min-h-0 flex-1 flex-col overflow-hidden border-t border-outline-variant bg-surface">
      <InvoiceDocumentView
        details={details}
        returnRequests={posProfile && details.doctype === "Sales Invoice" && details.docstatus === 1 && !details.is_return ? <ReturnRequests posProfile={posProfile} context="Customer" sourceDoctype="Sales Invoice" sourceName={details.name} online={isOnline} /> : null}
        print={() => void printReceipt()}
        printing={Boolean(printCall.loading)}
        printDisabled={profileLoading}
        allowReturn={
          details.doctype !== "Sales Order" &&
          allowReturns &&
          details.docstatus === 1 &&
          !details.is_return
        }
        returnDisabled={!isOnline}
        onReturn={openReturn}
        onEdit={onEdit}
        onCheckout={onCheckout}
        onStartSale={onStartSale}
        error={workflowError}
        allowPayments={bootstrap?.allow_customer_payments !== false}
        workflow={
          workflowActions.length ? (
            <div className="relative">
              <Button
                variant="outline"
                disabled={workflowActionCall.loading}
                onClick={() => setActionsOpen(!actionsOpen)}
                aria-expanded={actionsOpen}
              >
                Actions <ChevronDown className="ml-2 size-4" />
              </Button>
              {actionsOpen && (
                <div className="absolute bottom-full right-0 z-30 mb-2 min-w-52 rounded-lg border border-outline-variant bg-surface p-2 shadow-lg">
                  {workflowActions.map((transition) => (
                    <Button
                      key={transition.action}
                      variant="ghost"
                      className="w-full justify-start"
                      disabled={workflowActionCall.loading}
                      onClick={() => {
                        setActionsOpen(false);
                        void runWorkflowAction(transition.action);
                      }}
                    >
                      {transition.action}
                    </Button>
                  ))}
                </div>
              )}
            </div>
          ) : null
        }
      />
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
                <MobileFieldLabel className="mt-4 block text-sm font-medium" label={<> Reason for return </>}>
                <textarea
                    className="mt-1 min-h-20 w-full rounded-md border border-outline-variant bg-surface p-3 font-normal"
                    value={returnReason}
                    onChange={(event) => setReturnReason(event.target.value)}
                    placeholder="Damaged item, wrong product, customer return..."
                  />
                </MobileFieldLabel>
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

function money(value: number, currency?: string) {
  return new Intl.NumberFormat(undefined, {
    style: currency ? "currency" : "decimal",
    currency: currency || undefined,
  }).format(value);
}
