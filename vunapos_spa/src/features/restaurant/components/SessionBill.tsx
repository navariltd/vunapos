import { useRef, useState } from "react";
import { Printer, RefreshCw } from "lucide-react";
import { useFrappePostCall } from "frappe-react-sdk";
import { Button } from "../../../components/ui/Button";
import { ConfirmDialog } from "../../../components/ui/ConfirmDialog";
import { recoveryProblem } from "../../pos/gatewayRecovery";
import { totalToMinorUnits } from "../../pos/paymentAllocation";
import { CheckoutDialog } from "../../pos/components/CheckoutDialog";
import { useRestaurantPin } from "../pinContext";
import { useBootstrapData } from "../../pos/hooks/useBootstrapData";
import { useGatewayPayments } from "../../pos/hooks/useGatewayPayments";
import { useUiFeedbackStore } from "../../pos/stores/uiFeedbackStore";
import { formatCurrency, getPaymentModes } from "../../pos/utils";
import { printHtml } from "../../../lib/printHtml";
import { autoPrintCheckoutReceipt } from "../../../services/checkoutPrinting";
import { pendingBillMessage } from "../billQueue";
import { soldByText } from "../soldBy";
import {
  checkoutSession,
  confirmKioskPayment,
  previewSessionBill,
  renderInvoice,
  renderSessionBill,
  searchCheckoutLinkOptions,
  getCustomerAddresses,
  getCustomerLoyalty,
  VunaApiError,
  vunaMethods,
  unwrapVunaResponse,
} from "../../../services/vunaApi";
import { navigateToInvoice } from "../../../lib/stores/navigationStore";
import { Sheet } from "../../../components/ui/Sheet";
import { RecordWalkout } from "./RecordWalkout";
import { useOrderDraftStore } from "../stores/orderDraftStore";
import type { RestaurantSessionDTO, SessionBillDTO } from "../types";
import type {
  PaymentInput,
  CustomerAddressDTO,
  CustomerLoyaltyDTO,
} from "../../pos/types";

/** A session bill is controlled data, never substituted into the retail cart store. */
export function SessionBill({
  session,
  posProfile,
  unsent,
  onChanged,
  primary = false,
}: {
  session: RestaurantSessionDTO;
  posProfile: string;
  unsent: boolean;
  onChanged: () => void;
  /** Show the opening button as the main action, as on the kiosk order banner. */
  primary?: boolean;
}) {
  const bootstrap = useBootstrapData().data;
  const pin = useRestaurantPin();
  const previewCall = useFrappePostCall(vunaMethods.previewSessionBill);
  const checkoutCall = useFrappePostCall(vunaMethods.checkoutSession);
  const confirmCall = useFrappePostCall(vunaMethods.confirmKioskPayment);
  const printCall = useFrappePostCall(vunaMethods.renderInvoice);
  const unpaidPrintCall = useFrappePostCall(vunaMethods.renderSessionBill);
  const linkOptions = useFrappePostCall(vunaMethods.searchCheckoutLinkOptions);
  const addressCall = useFrappePostCall(vunaMethods.getCustomerAddresses);
  const loyaltyCall = useFrappePostCall(vunaMethods.getCustomerLoyalty);
  const gateway = useGatewayPayments();
  const handoverCall = useFrappePostCall(vunaMethods.handoverSessionPayment);
  const [handover, setHandover] = useState<string | null>(null);
  const [handoverReason, setHandoverReason] = useState("");
  const [handoverAttempted, setHandoverAttempted] = useState(false);
  const handoverReasonRef = useRef<HTMLTextAreaElement>(null);
  const handoverRunning = useRef(false);
  const toast = useUiFeedbackStore((s) => s.showToast);
  const markChanged = useOrderDraftStore((s) => s.markOrdersChanged);
  const [bill, setBill] = useState<SessionBillDTO | null>(null);
  const [paying, setPaying] = useState(false);
  const [decision, setDecision] = useState<{ key: string; pin: string }>();
  const pinKey = JSON.stringify([session.name, session.customer, session.receipt_kra_pin]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [addresses, setAddresses] = useState<CustomerAddressDTO[]>([]);
  const [shippingAddress, setShippingAddress] = useState("");
  const [loyalty, setLoyalty] = useState<CustomerLoyaltyDTO | null>(null);
  const running = useRef(false);
  const canPay = Boolean(bootstrap?.can_take_payment);
  // A kiosk order paid at the counter first is confirmed here: taking its payment
  // sends it to the kitchen and bills it in one step.
  const kioskConfirm = session.kiosk_status === "Awaiting Payment";
  const kioskLabel = `Kiosk order ${session.order_number ?? ""}`.trim();
  const currency = session.currency || bootstrap?.currency;
  const failed = (cause: unknown) => {
    pin.failed(cause);
    const message =
      cause instanceof Error
        ? cause.message
        : "Unable to prepare the session bill.";
    setError(message);
    toast({ type: "error", message });
  };
  const open = async () => {
    if (running.current) return;
    running.current = true;
    setBusy(true);
    setError(null);
    try {
      const [next, loadedAddresses, customerLoyalty] = await Promise.all([
        previewSessionBill(previewCall.call, {
          session: session.name,
          pos_profile: posProfile,
        }),
        canPay
          ? getCustomerAddresses(addressCall.call, {
              customer: session.customer,
              pos_profile: posProfile,
            })
          : Promise.resolve([]),
        canPay
          ? getCustomerLoyalty(loyaltyCall.call, {
              customer: session.customer,
              pos_profile: posProfile,
            })
          : Promise.resolve(null),
      ]);
      const total = Number(
        next.invoice.totals.rounded_total ||
          next.invoice.totals.grand_total ||
          0
      );
      const problem = recoveryProblem(
        next.gateway_links || [],
        getPaymentModes(bootstrap),
        totalToMinorUnits(total, bootstrap?.currency_precision || 2),
        bootstrap?.currency_precision || 2
      );
      if (problem) setError(problem);
      setAddresses(loadedAddresses);
      setShippingAddress(
        loadedAddresses.find((address) => address.is_default)?.name ||
          loadedAddresses[0]?.name ||
          ""
      );
      setLoyalty(customerLoyalty);
      setBill(next);
    } catch (cause) {
      setBill(null);
      failed(cause);
    } finally {
      running.current = false;
      setBusy(false);
    }
  };
  const confirm = async (
    payments: PaymentInput[],
    _key: string,
    credit: boolean,
    dueDate?: string,
    points?: number,
    taxId?: string,
    shippingAddress?: string,
    fields?: Record<string, string | number | boolean | null>
  ) => {
    if (!bill || running.current) return;
    running.current = true;
    setBusy(true);
    setError(null);
    try {
      const params = {
        ...pin.credentials(),
        session: session.name,
        pos_profile: posProfile,
        fingerprint: bill.fingerprint,
        payments,
        is_credit_sale: credit,
        due_date: dueDate,
        loyalty_points: points,
        tax_id: taxId,
        shipping_address_name: shippingAddress,
        checkout_fields: fields,
      };
      const result = kioskConfirm
        ? await confirmKioskPayment(confirmCall.call, params)
        : await checkoutSession(checkoutCall.call, params);
      pin.completed();
      const tablesHeld = result.session.kiosk_status === "Paid";
      toast({
        type: ["Failed", "Requires Review"].includes(result.invoice.queue_status || "") ? "error" : "info",
        message: kioskConfirm
          ? `${kioskLabel} paid and sent to the kitchen. Receipt ${result.invoice.name}.`
          : result.invoice.docstatus === 1
          ? `Bill ${result.invoice.name} completed. The visit is settled${
              tablesHeld ? "." : " and its tables released."
            }`
          : pendingBillMessage(result.invoice),
      });
      const printer = bootstrap?.retail_receipt_printer;
      if (((result.submitted_now && result.invoice.docstatus === 1) || result.queued_now) && printer) {
        // Dispatch from this billing till only; never from a visit refresh or KDS update.
        void autoPrintCheckoutReceipt(
          { invoice: result.invoice, printPayload: null }, posProfile, printer, bootstrap?.print_format
        ).catch((cause: unknown) => toast({
          type: "error",
          message: `Receipt delivery for ${result.invoice.name} wasn't confirmed. ${cause instanceof Error ? cause.message : ""} Check Sales History before reprinting.`,
        }));
      } else if (!printer && kioskConfirm && result.invoice.docstatus === 1 && result.submitted_now !== false) {
        try {
          const receipt = await renderInvoice(printCall.call, {
            invoice_doctype: result.invoice.doctype || "Sales Invoice",
            invoice_name: result.invoice.name,
            print_format: bootstrap?.print_format || undefined,
          });
          printHtml(receipt.html);
        } catch (printError) {
          toast({
            type: "error",
            message:
              printError instanceof Error
                ? `The payment is recorded, but the receipt did not print: ${printError.message}`
                : "The payment is recorded, but the receipt did not print. Reprint it from View receipt.",
          });
        }
      }
      setPaying(false);
      setBill(null);
      markChanged();
      onChanged();
    } catch (cause) {
      failed(cause);
      if (
        cause instanceof VunaApiError &&
        cause.code === "SESSION_BILL_CHANGED"
      ) {
        try {
          setBill(
            await previewSessionBill(previewCall.call, {
              session: session.name,
              pos_profile: posProfile,
            })
          );
        } catch (refreshError) {
          failed(refreshError);
        }
      }
    } finally {
      running.current = false;
      setBusy(false);
    }
  };
  if (session.status === "Settled" && !canPay)
    return (
      <span className="text-xs text-primary">
        {session.walkout_reason ? "Walkout recorded" : "Settled"} ·{" "}
        {session.billing_invoice}
      </span>
    );
  if (session.status === "Settled")
    return (
      <Button
        variant="ghost"
        onClick={() => {
          if (session.billing_invoice)
            navigateToInvoice(
              session.billing_invoice,
              session.billing_doctype || "Sales Invoice"
            );
        }}
      >
        {session.walkout_reason ? "View walkout bill" : "View receipt"} ·{" "}
        {session.billing_invoice}
      </Button>
    );
  if (!session.rounds.some((row) => row.status !== "Cancelled")) return null;
  return (
    <>
      <Button
        variant={primary ? "primary" : "ghost"}
        size={primary ? "sm" : "md"}
        disabled={unsent || busy || (session.status === "Settling" && !canPay)}
        onClick={() => void open()}
        title={
          unsent
            ? "Place or clear the unsent items before reviewing the full bill."
            : undefined
        }
      >
        {busy
          ? "Preparing bill…"
          : session.status === "Settling"
          ? "View pending bill"
          : kioskConfirm && canPay
          ? "Confirm payment"
          : "View bill"}
      </Button>
      <Sheet
        isOpen={Boolean(bill) && !paying}
        title={
          kioskConfirm ? `Confirm payment · ${kioskLabel}` : "Unpaid bill"
        }
        description={session.name}
        onClose={() => {
          if (!busy) setBill(null);
        }}
        footer={
          <div className="flex flex-wrap items-center gap-2">
            <Button variant="outline" size="icon" aria-label="Refresh bill" title="Refresh bill" disabled={busy} onClick={() => void open()}>
              <RefreshCw className={`size-4 ${busy ? "animate-spin" : ""}`} />
            </Button>
            {bill?.session.status === "Open" ? (
              <Button
                variant="outline"
                disabled={busy}
                onClick={async () => {
                  if (running.current) return;
                  running.current = true;
                  setBusy(true);
                  setError(null);
                  try {
                    const rendered = await renderSessionBill(
                      unpaidPrintCall.call,
                      {
                        session: session.name,
                        pos_profile: posProfile,
                        fingerprint: bill.fingerprint,
                      }
                    );
                    printHtml(rendered.html);
                  } catch (cause) {
                    failed(cause);
                  } finally {
                    running.current = false;
                    setBusy(false);
                  }
                }}
              >
                <Printer className="mr-2 size-4" />Print bill
              </Button>
            ) : null}
            {canPay && bill?.session.status === "Open" ? (
              <RecordWalkout
                bill={bill}
                posProfile={posProfile}
                currency={currency}
                onBusy={setBusy}
                disabled={
                  busy ||
                  bill.can_checkout === false ||
                  Boolean(
                    recoveryProblem(
                      bill.gateway_links || [],
                      getPaymentModes(bootstrap),
                      totalToMinorUnits(
                        Number(
                          bill.invoice.totals.rounded_total ||
                            bill.invoice.totals.grand_total
                        ),
                        bootstrap?.currency_precision || 2
                      ),
                      bootstrap?.currency_precision || 2
                    )
                  )
                }
                onRecorded={(result) => {
                  toast({
                    type: "info",
                    message:
                      result.invoice.docstatus === 1
                        ? `Walkout recorded on ${result.invoice.name}. The unpaid balance remains due; tables are released.`
                        : `Walkout recorded on ${result.invoice.name}. Workflow approval is still required; tables remain occupied.`,
                  });
                  setBill(null);
                  markChanged();
                  onChanged();
                }}
              />
            ) : null}
            {canPay && bill?.session.status === "Open" ? (
              <Button
                className="w-full"
                disabled={
                  bill.can_checkout === false ||
                  busy ||
                  Boolean(
                    recoveryProblem(
                      bill.gateway_links || [],
                      getPaymentModes(bootstrap),
                      totalToMinorUnits(
                        Number(
                          bill.invoice.totals.rounded_total ||
                            bill.invoice.totals.grand_total
                        ),
                        bootstrap?.currency_precision || 2
                      ),
                      bootstrap?.currency_precision || 2
                    )
                  )
                }
                onClick={() => setPaying(true)}
              >
                {kioskConfirm ? "Take payment" : "Checkout"}
              </Button>
            ) : null}
          </div>
        }
      >
        {bill?.session.walkout_reason ? (
          <p
            role="status"
            className="mb-4 rounded-md border border-outline-variant p-3 text-sm"
          >
            Walkout: {bill.session.walkout_reason} · Approved by{" "}
            {bill.session.walkout_by}
          </p>
        ) : null}
        {bill?.session.status === "Settling" ? (
          <div
            role="status"
            className="mb-4 space-y-2 rounded-md border border-outline-variant p-3 text-sm"
          >
            <p>
              {pendingBillMessage(bill.invoice)}
            </p>
            {bill.invoice.name ? (
              <Button
                size="sm"
                variant="ghost"
                onClick={() =>
                  navigateToInvoice(bill.invoice.name!, bill.invoice.doctype)
                }
              >
                Open invoice
              </Button>
            ) : null}
          </div>
        ) : null}
        {bill?.gateway_links?.length ? (
          <section
            className="mb-4 space-y-3 border-b border-outline-variant pb-4 text-sm"
            aria-label="Existing visit payments"
          >
            <h3 className="font-semibold">Existing visit payments</h3>
            {bill.gateway_links.map((link) => (
              <div key={link.name}>
                <p className="font-medium">
                  {link.mode_of_payment} ·{" "}
                  {formatCurrency(link.amount, link.currency)} · {link.status}
                </p>
                <p className="text-xs text-on-surface-variant">
                  {link.transaction_reference || link.name} · Original cashier:{" "}
                  {link.cashier} · {link.opening_entry}
                </p>
                {link.remarks ? <p>{link.remarks}</p> : null}
                {link.handover_required ? (
                  <p className="text-error">
                    Manager handover required. Do not take another payment.
                  </p>
                ) : null}
                {link.handover_required && link.can_handover && canPay ? (
                  <Button
                    size="sm"
                    variant="ghost"
                    onClick={() => {
                      setHandoverReason("");
                      setHandoverAttempted(false);
                      setHandover(link.name);
                    }}
                  >
                    Take over on this till
                  </Button>
                ) : null}
              </div>
            ))}
          </section>
        ) : null}
        {bill ? (
          <div className="space-y-4 text-sm">
            {bill.will_complete_preparation ? (
              <p
                role="status"
                className="rounded-md bg-amber-50 p-3 text-amber-900 dark:bg-amber-950 dark:text-amber-100"
              >
                {kioskConfirm
                  ? "Taking the payment sends this order to the kitchen and bills it at once. Stock for its prepared dishes moves now; the kitchen still accepts, starts and readies each ticket."
                  : "Checkout completes the remaining stock transfers and manufacturing. Submitting the final bill marks the remaining dishes served and clears their tickets from the kitchen board."}
              </p>
            ) : null}
            {bill.checkout_block_reason ? (
              <p
                role="status"
                className="rounded-md bg-surface-container p-3 text-on-surface-variant"
              >
                {bill.checkout_block_reason}
              </p>
            ) : null}
            <p>
              {session.customer_name} ·{" "}
              {session.tables
                .filter((row) => !row.released_at)
                .map((row) => row.table_label)
                .join(", ") || session.service_type}
              {soldByText(session) ? ` · ${soldByText(session)}` : ""}
            </p>
            <ul className="divide-y divide-outline-variant">
              {bill.invoice.items.map((row, index) => (
                <li
                  key={`${row.row_name}-${index}`}
                  className="flex flex-wrap justify-between gap-3 py-2"
                >
                  <span>
                    {row.qty} {row.uom} × {row.item_name}
                    {Number(row.distributed_discount_amount) > 0 ? (
                      <span className="block text-xs text-on-surface-variant">
                        Additional discount (excl.):{" "}
                        {formatCurrency(
                          row.distributed_discount_amount,
                          currency
                        )}
                      </span>
                    ) : null}
                  </span>
                  <span className="ml-auto text-right tabular-nums">
                    {formatCurrency(row.amount, currency)}
                  </span>
                </li>
              ))}
            </ul>
            <p className="flex justify-between gap-3 text-xs text-on-surface-variant tabular-nums">
              <span>Subtotal</span>
              <span>
                {formatCurrency(bill.invoice.totals.net_total, currency)}
              </span>
            </p>
            {bill.invoice.taxes?.map((tax, index) => (
              <p key={index} className="flex justify-between gap-3 text-xs text-on-surface-variant tabular-nums">
                <span>{tax.description}</span>
                <span>{formatCurrency(tax.tax_amount, currency)}</span>
              </p>
            ))}
            <p className="flex flex-wrap justify-between gap-3 border-t border-outline-variant pt-3 text-lg font-semibold tabular-nums">
              <span>Total</span>
              <span>
                {formatCurrency(
                  bill.invoice.totals.rounded_total ||
                    bill.invoice.totals.grand_total,
                  currency
                )}
              </span>
            </p>
          </div>
        ) : null}
      </Sheet>
      <ConfirmDialog
        isOpen={Boolean(handover)}
        title="Approve payment handover"
        description="Assign this receipt to your current till and open shift. The original cashier and shift remain recorded. This does not charge the customer or refund money."
        confirmLabel="Approve handover"
        loading={busy}
        confirmDisabled={busy}
        onCancel={() => {
          if (!busy) setHandover(null);
        }}
        onConfirm={() => {
          if (!handover || busy || handoverRunning.current) return;
          setHandoverAttempted(true);
          if (!handoverReason.trim()) { handoverReasonRef.current?.focus(); return; }
          handoverRunning.current = true;
          setBusy(true);
          void handoverCall
            .call({
              link: handover,
              session: session.name,
              pos_profile: posProfile,
              reason: handoverReason.trim(),
            })
            .then((result) => {
              unwrapVunaResponse(result);
              setHandover(null);
              return open();
            })
            .catch(failed)
            .finally(() => { handoverRunning.current = false; setBusy(false); });
        }}
      >
        <label className="block text-sm">
          Reason
          <textarea
            ref={handoverReasonRef}
            disabled={busy}
            aria-invalid={handoverAttempted && !handoverReason.trim()}
            aria-describedby={handoverAttempted && !handoverReason.trim() ? "handover-reason-error" : undefined}
            className="mt-1 w-full rounded-md border border-outline-variant bg-surface p-2 aria-invalid:border-error"
            maxLength={500}
            value={handoverReason}
            onChange={(event) => setHandoverReason(event.target.value)}
          />
          {handoverAttempted && !handoverReason.trim() ? <span id="handover-reason-error" role="alert" className="mt-1 block text-sm text-error">Enter a reason for the handover.</span> : null}
        </label>
      </ConfirmDialog>
      <CheckoutDialog
        isOpen={paying && Boolean(bill)}
        presentation={{ invoice: bill?.invoice || null, isSubmitting: busy }}
        hideCartActions
        initialGatewayLinks={bill?.gateway_links}
        modesOfPayment={getPaymentModes(bootstrap)}
        currency={currency || undefined}
        currencyPrecision={bootstrap?.currency_precision}
        walkInPin={bootstrap?.ask_walkin_kra_pin ? {
          value: decision?.key === pinKey ? decision.pin : session.receipt_kra_pin || null,
          choose: pin => setDecision({ key: pinKey, pin }),
        } : undefined}
        customer={{
          is_walkin: session.customer_is_walkin,
          customer: session.customer,
          customer_name: session.customer_name,
        }}
        customerAddresses={addresses}
        showShippingAddress={bootstrap?.show_shipping_address}
        shippingAddressRequired={bootstrap?.shipping_address_required}
        shippingAddressName={shippingAddress}
        onShippingAddressChange={setShippingAddress}
        customerLoyalty={loyalty}
        allowCreditSales={bootstrap?.allow_credit_sales}
        allowPartialPayment={bootstrap?.allow_partial_payment}
        disallowChange={bootstrap?.restaurant?.checkout_payment_entries}
        requireBankPaymentReference={bootstrap?.require_bank_payment_reference}
        autoAllocatePaymentBalance={bootstrap?.auto_allocate_payment_balance}
        defaultSaleType={bootstrap?.default_sale_type}
        checkoutFields={bootstrap?.checkout_fields}
        workflow={bootstrap?.workflow}
        error={error}
        posProfile={posProfile}
        onSearchCheckoutLinkOptions={(params) =>
          searchCheckoutLinkOptions(linkOptions.call, params)
        }
        onClear={() => {}}
        onHold={() => {}}
        onClose={() => {
          if (!busy) {
            setPaying(false);
            // Refresh persisted gateway state before another checkout mount.
            // Back must not forget a prompt and invite a second STK charge.
            void open();
          }
        }}
        onConfirm={(...args) => void confirm(...args)}
        onPreviewLoyalty={async (points) => {
          const next = await previewSessionBill(previewCall.call, {
            session: session.name,
            pos_profile: posProfile,
            loyalty_points: points,
          });
          if (next.gateway_links?.length)
            throw new Error(
              "Resolve the active gateway prompt before changing loyalty redemption."
            );
          setBill(next);
          return next.invoice;
        }}
        onResolveCustomerPhone={gateway.getCustomerContactPhone}
        onCheckGatewayPayment={gateway.getGatewayPaymentStatus}
        onCancelGatewayPayment={gateway.cancelGatewayPaymentLink}
        onInitiateGatewayPayment={(params) =>
          gateway.initiateStkPayment({
            ...params,
            pos_profile: posProfile,
            customer: session.customer,
            currency: currency || undefined,
            account_reference: bill?.account_reference,
            restaurant_session: session.name,
            bill_fingerprint: bill?.fingerprint,
            loyalty_points: bill?.invoice.loyalty_points || undefined,
          })
        }
        onAttachC2bGatewayPayment={(params) =>
          gateway.attachC2bPayment({
            ...params,
            pos_profile: posProfile,
            customer: session.customer,
            currency: currency || undefined,
            restaurant_session: session.name,
            bill_fingerprint: bill?.fingerprint,
            loyalty_points: bill?.invoice.loyalty_points || undefined,
          })
        }
        onSearchC2bGatewayPayments={(params) =>
          gateway.searchC2bPayments({
            ...params,
            pos_profile: posProfile,
            customer: session.customer,
            currency: currency || undefined,
          })
        }
      />
    </>
  );
}
