import {
  ArrowLeft,
  CreditCard,
  MoreHorizontal,
  Pencil,
  Printer,
  RotateCcw,
  ShoppingCart,
  UserRound,
} from "lucide-react";
import {
  useEffect,
  useRef,
  useState,
  useSyncExternalStore,
  type ReactNode,
} from "react";
import { Button } from "../../../components/ui/Button";
import {
  navigateToCustomer,
  navigateToCustomerPayment,
  navigateToPosPage,
} from "../../../lib/stores/navigationStore";
import type { CustomerDTO, InvoiceItemDTO } from "../types";
import { statusBadgeClass } from "../utils";
import type { Details } from "./InvoiceDetailsPage";
import { LinkedPaymentEntryDetails } from "./LinkedPaymentEntryDetails";

function subscribePaymentLocation(notify: () => void) {
  window.addEventListener("popstate", notify);
  window.addEventListener("hashchange", notify);
  return () => {
    window.removeEventListener("popstate", notify);
    window.removeEventListener("hashchange", notify);
  };
}
function paymentFromLocation() {
  return (
    new URLSearchParams(window.location.hash.slice(1)).get("payment-entry") ||
    ""
  );
}

function Section({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="min-w-0 border-b border-outline-variant py-5 last:border-0">
      <h3 className="mb-3 text-sm font-semibold">{title}</h3>
      {children}
    </section>
  );
}
function Value({
  label,
  children,
  emphasis = false,
}: {
  label: string;
  children: ReactNode;
  emphasis?: boolean;
}) {
  return (
    <div
      className={`flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1 py-1.5 text-sm ${emphasis ? "font-semibold" : ""}`}
    >
      <span className="text-on-surface-variant">{label}</span>
      <span className="min-w-0 break-words text-right tabular-nums [overflow-wrap:anywhere]">
        {children || "—"}
      </span>
    </div>
  );
}
function date(value?: string) {
  const [y, m, d] = (value || "").split(" ")[0].split("-");
  return d ? `${d}/${m}/${y}` : "—";
}
function ItemDetails({
  item,
  money,
}: {
  item: InvoiceItemDTO;
  money: (n: number) => string;
}) {
  const batches =
    item.batch_allocations?.map((b) => `${b.batch_no} (${b.qty})`).join(", ") ||
    item.batch_no;
  const serials = item.serial_allocations?.map((s) => s.serial_no).join(", ");
  if (
    !batches &&
    !serials &&
    !item.discount_amount &&
    !item.discount_percentage &&
    !item.warehouse &&
    !item.item_note
  )
    return null;
  return (
    <details className="mt-2 text-xs text-on-surface-variant">
      <summary className="w-fit cursor-pointer py-2 focus-visible:outline-primary">
        Item details
      </summary>
      <div className="space-y-1 break-words rounded-md bg-surface-container p-3 [overflow-wrap:anywhere]">
        {batches && <p>Batch · {batches}</p>}
        {serials && <p>Serial · {serials}</p>}
        {!!item.discount_percentage && (
          <p>Discount · {item.discount_percentage}%</p>
        )}
        {!!item.discount_amount && (
          <p>Discount amount · {money(item.discount_amount)}</p>
        )}
        {item.warehouse && <p>Warehouse · {item.warehouse}</p>}
        {item.item_note && <p>{item.item_note}</p>}
      </div>
    </details>
  );
}

/** Shared invoice and order presentation; mutations and their safeguards stay in the page controller. */
export function InvoiceDocumentView({
  details,
  print,
  printing,
  allowReturn,
  returnDisabled,
  onReturn,
  onEdit,
  onCheckout,
  onStartSale,
  workflow,
  error,
  allowPayments = true,
  printDisabled = false,
  returnRequests,
}: {
  details: Details;
  print: () => void;
  printing: boolean;
  printDisabled?: boolean;
  allowReturn: boolean;
  returnDisabled: boolean;
  onReturn: () => void;
  onEdit?: () => void;
  onCheckout?: () => void;
  onStartSale: (customer: CustomerDTO) => void;
  workflow: ReactNode;
  error?: string;
  allowPayments?: boolean;
  returnRequests?: ReactNode;
}) {
  const [more, setMore] = useState(false);
  const paymentName = useSyncExternalStore(
    subscribePaymentLocation,
    paymentFromLocation,
    () => "",
  );
  const selectedPayment = details.payment_entries.find(
    (payment) => payment.name === paymentName,
  );
  function openPayment(name: string) {
    window.history.pushState(
      { ...window.history.state, vunaposLinkedPayment: details.name },
      "",
      `#payment-entry=${encodeURIComponent(name)}`,
    );
    window.dispatchEvent(new PopStateEvent("popstate"));
  }
  function closePayment() {
    if (window.history.state?.vunaposLinkedPayment === details.name)
      window.history.back();
    else {
      window.history.replaceState(
        window.history.state,
        "",
        window.location.pathname + window.location.search,
      );
      window.dispatchEvent(new PopStateEvent("popstate"));
    }
  }
  const menu = useRef<HTMLDivElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    if (!more) return;
    const outside = (e: PointerEvent) => {
      if (!menu.current?.contains(e.target as Node)) setMore(false);
    };
    const escape = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        setMore(false);
        trigger.current?.focus();
      }
    };
    document.addEventListener("pointerdown", outside);
    document.addEventListener("keydown", escape);
    return () => {
      document.removeEventListener("pointerdown", outside);
      document.removeEventListener("keydown", escape);
    };
  }, [more]);
  const money = (n: number) =>
    new Intl.NumberFormat(undefined, {
      style: details.currency ? "currency" : "decimal",
      currency: details.currency || undefined,
    }).format(n);
  const isOrder = details.doctype === "Sales Order";
  const total = details.totals.rounded_total || details.totals.grand_total || 0;
  const outstanding = details.totals.outstanding_amount || 0;
  const canReceive =
    !isOrder && allowPayments && !!details.customer && outstanding > 0;
  const canEdit =
    details.docstatus === 0 && details.can_edit !== false && !!onEdit;
  const canCheckout = details.docstatus === 0 && !!onCheckout;
  const status =
    details.workflow_enabled && details.workflow_state
      ? details.workflow_state
      : details.status;
  const primary = canCheckout
    ? "Checkout"
    : canEdit
      ? isOrder
        ? "Resume order"
        : "Resume sale"
      : canReceive
        ? "Receive payment"
        : "Print receipt";
  const receive = () =>
    navigateToCustomerPayment(details.customer || "", details.name);
  const primaryAction = () => {
    if (canCheckout) onCheckout?.();
    else if (canEdit) onEdit?.();
    else if (canReceive) receive();
    else print();
  };
  const desk = `/app/${details.doctype.toLowerCase().replaceAll(" ", "-")}/${encodeURIComponent(details.name)}`;
  const financial = (
    <div className="rounded-lg bg-surface-container p-4 sm:p-5">
      <p className="text-xs text-on-surface-variant">Grand total</p>
      <p className="mt-1 break-words text-2xl font-semibold tabular-nums [overflow-wrap:anywhere]">
        {money(total)}
      </p>
      <div className="mt-3 border-t border-outline-variant pt-2">
        <Value label={isOrder ? "Advance paid" : "Paid"}>
          {money(details.totals.paid_amount || 0)}
        </Value>
        {!isOrder && (
          <Value label="Outstanding" emphasis>
            <span
              className={
                outstanding > 0 ? "text-on-tertiary-container" : undefined
              }
            >
              {money(outstanding)}
            </span>
          </Value>
        )}
        {!isOrder && details.due_date && (
          <Value label="Payment due">{date(details.due_date)}</Value>
        )}
      </div>
    </div>
  );
  const taxes = (
    <>
      <Value label="Net total">{money(details.totals.net_total || 0)}</Value>
      {details.taxes?.map((tax, i) => (
        <Value key={i} label={tax.description || tax.account_head || "Tax"}>
          {money(tax.tax_amount || 0)}
        </Value>
      ))}
      {details.totals.total_taxes_and_charges != null && (
        <Value label="Taxes">
          {money(details.totals.total_taxes_and_charges)}
        </Value>
      )}
      {total !== details.totals.grand_total && (
        <Value label="Grand total before rounding">
          {money(details.totals.grand_total || 0)}
        </Value>
      )}
      {!!details.totals.change_amount && (
        <Value label="Change">{money(details.totals.change_amount)}</Value>
      )}
      {!!details.loyalty_amount && (
        <Value label="Loyalty redemption">
          {money(details.loyalty_amount)}
        </Value>
      )}
    </>
  );
  const audit = (
    <>
      {[
        ["Cashier", details.cashier],
        ["POS Profile", details.pos_profile],
        ["Opening Entry", details.opening_entry],
        ["Closing Entry", details.closing_entry],
        ["Warehouse", details.warehouse],
      ].map(([label, value]) => (
        <Value key={label} label={label || ""}>
          {value}
        </Value>
      ))}
    </>
  );
  const actions = (
    <>
      <div className="flex flex-wrap gap-2 [&>button]:flex-1 lg:[&>button]:flex-none">
        {!isOrder && allowReturn && (
          <Button
            variant="outline"
            disabled={returnDisabled}
            onClick={onReturn}
          >
            <RotateCcw className="mr-2 size-4 shrink-0" />
            Return items
          </Button>
        )}
        {primary !== "Print receipt" && (
          <Button
            variant="outline"
            disabled={printing || printDisabled}
            onClick={print}
          >
            <Printer className="mr-2 size-4 shrink-0" />
            {printing ? "Printing…" : "Print receipt"}
          </Button>
        )}
        {canEdit && canCheckout && (
          <Button variant="outline" onClick={onEdit}>
            <Pencil className="mr-2 size-4" />
            Edit
          </Button>
        )}
        {workflow}
      </div>
      <Button
        className="w-full gap-2 lg:w-auto"
        disabled={primary === "Print receipt" && (printing || printDisabled)}
        onClick={primaryAction}
      >
        {primary === "Print receipt" ? (
          <Printer size={18} />
        ) : primary === "Receive payment" ? (
          <CreditCard size={18} />
        ) : (
          <ShoppingCart size={18} />
        )}{" "}
        {primary === "Print receipt" && printing ? "Printing…" : primary}
      </Button>
    </>
  );
  return (
    <div className="retail-theme flex min-h-0 flex-1 flex-col bg-surface">
      {paymentName && (
        <LinkedPaymentEntryDetails
          payment={selectedPayment}
          invoiceName={details.name}
          isOrder={isOrder}
          money={money}
          onBack={closePayment}
        />
      )}
      <div className={paymentName ? "hidden" : "flex min-h-0 flex-1 flex-col"}>
        <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain">
          <div className="mx-auto max-w-7xl px-4 py-4 sm:px-6 lg:py-6">
            <header className="flex items-start gap-3 border-b border-outline-variant pb-5">
              <Button
                variant="ghost"
                size="icon"
                aria-label="Back to invoices"
                onClick={() => navigateToPosPage("Invoices")}
                className="shrink-0"
              >
                <ArrowLeft size={20} />
              </Button>
              <div className="min-w-0 flex-1">
                <h1 className="break-words text-lg font-semibold sm:text-xl [overflow-wrap:anywhere]">
                  {details.name}
                </h1>
                <div className="mt-2 flex flex-wrap items-center gap-2">
                  <span
                    className={`rounded-full px-2 py-1 text-xs font-medium ${statusBadgeClass(status, !!details.workflow_enabled)}`}
                  >
                    {status}
                  </span>
                  {!isOrder && details.is_credit_sale && (
                    <span className="rounded-full bg-surface-container px-2 py-1 text-xs">
                      Credit Sale
                    </span>
                  )}
                  <span className="text-xs text-on-surface-variant">
                    {date(details.posting_date)} ·{" "}
                    {details.posting_time
                      ?.split(".")[0]
                      ?.split(":")
                      .slice(0, 2)
                      .map((part) => part.padStart(2, "0"))
                      .join(":") || "—"}
                  </span>
                </div>
              </div>
              <div className="relative shrink-0" ref={menu}>
                <button
                  ref={trigger}
                  className="flex size-11 items-center justify-center rounded-md border border-outline-variant hover:bg-surface-container focus-visible:outline-primary"
                  aria-label="More invoice actions"
                  aria-expanded={more}
                  onClick={() => setMore(!more)}
                >
                  <MoreHorizontal size={20} />
                </button>
                {more && (
                  <div
                    className="absolute right-0 z-30 mt-2 w-60 rounded-lg border border-outline-variant bg-surface p-2 shadow-lg"
                    aria-label="Invoice actions"
                  >
                    <Button
                      variant="ghost"
                      className="w-full justify-start"
                      onClick={() => {
                        setMore(false);
                        navigateToCustomer(details.customer || "");
                      }}
                    >
                      <UserRound size={16} className="mr-2" />
                      View customer
                    </Button>
                    <Button
                      variant="ghost"
                      className="mt-1 w-full justify-start"
                      onClick={() => {
                        setMore(false);
                        onStartSale({
                          customer: details.customer || "",
                          customer_name:
                            details.customer_name || details.customer || "",
                        });
                      }}
                    >
                      <ShoppingCart size={16} className="mr-2" />
                      New sale
                    </Button>
                    <a
                      className="mt-1 flex min-h-11 items-center rounded-md px-4 text-sm hover:bg-surface-container focus-visible:outline-primary"
                      href={desk}
                      target="_blank"
                      rel="noreferrer"
                    >
                      Open in Desk
                    </a>
                  </div>
                )}
              </div>
            </header>
            <div className="hidden flex-wrap justify-end gap-2 py-4 lg:flex">
              {actions}
            </div>
            {error && (
              <p
                role="alert"
                className="my-3 rounded-md bg-error-container p-3 text-sm text-on-error-container"
              >
                {error}
              </p>
            )}
            <div className="pt-5 lg:hidden">{financial}</div>
            <div className="grid min-w-0 gap-x-8 lg:grid-cols-[minmax(0,1.65fr)_minmax(0,1fr)]">
              <div className="min-w-0">
                <Section title="Customer">
                  <div className="flex items-start gap-3">
                    <UserRound className="mt-0.5 size-5 shrink-0 text-on-surface-variant" />
                    <div className="min-w-0 break-words">
                      <p className="font-medium">
                        {details.customer_name || details.customer}
                      </p>
                      <p className="text-xs text-on-surface-variant">
                        {details.customer}
                      </p>
                    </div>
                  </div>
                </Section>
                <Section title={`Items · ${details.items.length}`}>
                  <p className="mb-3 text-xs text-on-surface-variant">
                    Total quantity ·{" "}
                    {details.items.reduce(
                      (sum, row) => sum + Number(row.qty),
                      0,
                    )}
                  </p>
                  <table className="hidden w-full table-fixed text-sm md:table">
                    <thead className="text-left text-xs text-on-surface-variant">
                      <tr>
                        <th className="w-[44%] pb-2 font-normal">Item</th>
                        <th className="pb-2 font-normal">Qty / UOM</th>
                        <th className="pb-2 text-right font-normal">Rate</th>
                        <th className="pb-2 text-right font-normal">Amount</th>
                      </tr>
                    </thead>
                    <tbody>
                      {details.items.map((item) => (
                        <tr
                          key={item.row_name}
                          className="border-t border-outline-variant align-top"
                        >
                          <td className="py-3 pr-3">
                            <p className="break-words font-medium">
                              {item.item_name}
                            </p>
                            <p className="break-all text-xs text-on-surface-variant">
                              {item.item_code}
                            </p>
                            <ItemDetails item={item} money={money} />
                          </td>
                          <td className="break-words py-3 pr-2 tabular-nums">
                            {item.qty} {item.uom}
                          </td>
                          <td className="break-words py-3 pl-2 text-right tabular-nums">
                            {money(item.rate)}
                          </td>
                          <td className="break-words py-3 pl-2 text-right font-medium tabular-nums">
                            {money(item.amount)}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                  <div className="divide-y divide-outline-variant md:hidden">
                    {details.items.map((item) => (
                      <div key={item.row_name} className="py-3 first:pt-0">
                        <p className="break-words font-medium">
                          {item.item_name}
                        </p>
                        <p className="break-all text-xs text-on-surface-variant">
                          {item.item_code}
                        </p>
                        <div className="mt-2 flex flex-wrap justify-between gap-2 tabular-nums">
                          <span className="text-sm text-on-surface-variant">
                            {item.qty} {item.uom} × {money(item.rate)}
                          </span>
                          <span className="text-sm font-semibold">
                            {money(item.amount)}
                          </span>
                        </div>
                        <ItemDetails item={item} money={money} />
                      </div>
                    ))}
                  </div>
                </Section>
                <Section title="Payments">
                  <h4 className="mb-2 text-xs font-medium text-on-surface-variant">
                    Checkout payments
                  </h4>
                  {!!details.loyalty_points && (
                    <Value label="Loyalty points redeemed">
                      {details.loyalty_points.toLocaleString()}
                    </Value>
                  )}
                  {!!details.loyalty_amount && (
                    <Value label="Loyalty credit">
                      {money(details.loyalty_amount)}
                    </Value>
                  )}
                  {details.payments?.length ? (
                    details.payments.map((payment, i) => (
                      <div key={i}>
                        <Value label={payment.mode_of_payment}>
                          {money(payment.amount)}
                        </Value>
                        {(payment.transaction_reference ||
                          payment.reference_no ||
                          payment.ke_payment_request) && (
                          <p className="break-all text-xs text-on-surface-variant">
                            {payment.transaction_reference ||
                              payment.reference_no ||
                              payment.ke_payment_request}{" "}
                            {(payment.transaction_date ||
                              payment.reference_date) &&
                              `· ${date(payment.transaction_date || payment.reference_date)}`}
                          </p>
                        )}
                      </div>
                    ))
                  ) : (
                    <p className="text-sm text-on-surface-variant">
                      {details.loyalty_amount && details.loyalty_amount >= total
                        ? "Paid fully with loyalty points."
                        : "No deposit was received at checkout."}
                    </p>
                  )}
                  <h4 className="mb-2 mt-5 text-xs font-medium text-on-surface-variant">
                    Linked Payment Entries
                  </h4>
                  {details.payment_entries.length ? (
                    details.payment_entries.map((payment) => (
                      <div
                        key={payment.name}
                        className="border-b border-outline-variant py-3 last:border-0"
                      >
                        <div className="flex flex-wrap justify-between gap-2">
                          <a
                            className="break-all text-sm font-medium text-primary"
                            href={`#payment-entry=${encodeURIComponent(payment.name)}`}
                            onClick={(event) => {
                              if (
                                event.button !== 0 ||
                                event.ctrlKey ||
                                event.metaKey ||
                                event.shiftKey ||
                                event.altKey
                              )
                                return;
                              event.preventDefault();
                              openPayment(payment.name);
                            }}
                          >
                            {payment.name}
                          </a>
                          <span className="text-sm font-medium tabular-nums">
                            {money(payment.allocated_amount)}
                          </span>
                        </div>
                        <p className="mt-1 text-xs text-on-surface-variant">
                          {date(payment.posting_date)} ·{" "}
                          {payment.mode_of_payment || "Unspecified"} ·{" "}
                          {payment.docstatus === 2
                            ? "Cancelled"
                            : payment.docstatus === 0
                              ? "Draft"
                              : "Submitted"}
                        </p>
                      </div>
                    ))
                  ) : (
                    <p className="text-sm text-on-surface-variant">
                      No linked Payment Entries.
                    </p>
                  )}
                </Section>
                <div className="lg:hidden">
                  <details className="border-b border-outline-variant py-4">
                    <summary className="cursor-pointer py-2 text-sm font-semibold">
                      Taxes and totals
                    </summary>
                    <div className="pt-2">{taxes}</div>
                  </details>
                </div>
                {!isOrder && (
                  <div>
                    {returnRequests}
                    <Section title="Returns and credit notes">
                      {details.returns.length ? (
                        details.returns.map((row) => (
                          <div
                            key={row.name}
                            className="border-b border-outline-variant py-3 last:border-0"
                          >
                            <div className="flex flex-wrap justify-between gap-2">
                              <a
                                className="break-all text-sm font-medium text-primary"
                                href={`/app/${details.doctype.toLowerCase().replaceAll(" ", "-")}/${encodeURIComponent(row.name)}`}
                                target="_blank"
                                rel="noreferrer"
                              >
                                {row.name}
                              </a>
                              <span className="text-sm tabular-nums">
                                {money(row.grand_total)}
                              </span>
                            </div>
                            <p className="mt-1 text-xs text-on-surface-variant">
                              {date(row.posting_date)} ·{" "}
                              {row.docstatus === 2
                                ? "Cancelled"
                                : row.docstatus === 0
                                  ? "Draft"
                                  : "Submitted"}
                            </p>
                          </div>
                        ))
                      ) : (
                        <p className="text-sm text-on-surface-variant">
                          No returns have been created.
                        </p>
                      )}
                    </Section>
                  </div>
                )}
                <details className="py-4 lg:hidden">
                  <summary className="cursor-pointer py-2 text-sm font-semibold">
                    POS audit
                    <span className="mt-1 block break-words text-xs font-normal text-on-surface-variant">
                      {[details.cashier, details.pos_profile]
                        .filter(Boolean)
                        .join(" · ")}
                    </span>
                  </summary>
                  {audit}
                </details>
              </div>
              <aside className="hidden min-w-0 pt-5 lg:block">
                {financial}
                <Section title="Taxes and totals">{taxes}</Section>
                <Section title="POS audit">
                  {audit}
                  <a
                    className="mt-3 inline-flex min-h-11 items-center text-sm text-primary"
                    href={desk}
                    target="_blank"
                    rel="noreferrer"
                  >
                    Open in Desk
                  </a>
                </Section>
              </aside>
            </div>
          </div>
        </div>
        <footer
          className="shrink-0 space-y-2 border-t border-outline-variant bg-surface p-3 pb-[max(0.75rem,env(safe-area-inset-bottom))] lg:hidden"
          aria-label="Invoice actions"
        >
          {actions}
        </footer>
      </div>
    </div>
  );
}
