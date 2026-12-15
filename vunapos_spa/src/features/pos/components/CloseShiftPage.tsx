import { useMemo, useState } from "react";
import { AlertCircle, RefreshCw } from "lucide-react";
import { useFrappeGetCall, useFrappePostCall } from "frappe-react-sdk";

import type { POSClosingPreviewDTO } from "../types";
import { formatCurrency } from "../utils";
import { Button } from "../../../components/ui/Button";
import {
  ShiftBalanceCard,
  ShiftBalanceList,
  ShiftFrame,
  ShiftProfileField,
  ShiftDialog,
  ShiftMoneyInput,
} from "./ShiftFrame";
import { ShiftCashActions } from "./ShiftCashActions";
import { cachePosSession } from "../../../lib/cacheEngine";
import type { CachedPosSession } from "../../../lib/types";
import {
  closePosSession,
  unwrapVunaResponse,
  vunaMethods,
} from "../../../services/vunaApi";
import { useConnectivity } from "../hooks/useConnectivity";

type CloseShiftPageProps = {
  posProfile: string;
  currency?: string;
  onBack: () => void;
};

export function CloseShiftPage({
  posProfile,
  currency,
  onBack,
}: CloseShiftPageProps) {
  const { isReachable } = useConnectivity();
  const previewCall = useFrappeGetCall<unknown>(
    vunaMethods.getClosingPreview,
    { pos_profile: posProfile },
    ["vunapos_closing_preview", posProfile],
    {
      revalidateOnMount: true,
      dedupingInterval: 0,
      keepPreviousData: false,
    },
  );
  const closeCall = useFrappePostCall(vunaMethods.closePosSession);
  const preview = useMemo(() => {
    if (!previewCall.data) return null;
    try {
      const response = unwrapVunaResponse<POSClosingPreviewDTO>(
        previewCall.data,
      );
      // Be tolerant of a response cached by an older frontend/backend release.
      // The live revalidation above will replace it, but it must not crash this page first.
      return {
        ...response,
        invoices: Array.isArray(response.invoices) ? response.invoices : [],
        payments: Array.isArray(response.payments) ? response.payments : [],
      };
    } catch {
      return null;
    }
  }, [previewCall.data]);

  const loadError =
    previewCall.error?.message ||
    (!previewCall.isLoading && !preview
      ? "Unable to load closing summary"
      : "");
  return (
    <ClosingShiftForm
      posProfile={posProfile}
      currency={currency}
      onBack={onBack}
      preview={preview}
      loadError={loadError}
      loading={previewCall.isLoading}
      busy={closeCall.loading}
      reachable={isReachable}
      refresh={() => void previewCall.mutate()}
      submitCounts={async (opening_entry, closing_balances) => {
        const result = await closePosSession(closeCall.call, {
          pos_profile: posProfile,
          opening_entry,
          closing_balances,
        });
        if (result.session) {
          await cachePosSession(result.session as CachedPosSession);
        }
        // Re-run the top-level session gate immediately. The cached server result
        // already marks this session as closed, so sales stay blocked even if the
        // live session check is briefly unavailable during the reload.
        window.location.reload();
      }}
    />
  );
}

export function ClosingShiftForm({
  posProfile,
  currency,
  onBack,
  preview,
  loadError,
  loading,
  busy,
  reachable,
  refresh,
  submitCounts,
  requireCount = false,
}: CloseShiftPageProps & {
  preview: POSClosingPreviewDTO | null;
  loadError?: string;
  loading: boolean;
  busy: boolean;
  reachable: boolean;
  refresh: () => void;
  requireCount?: boolean;
  submitCounts: (
    opening: string,
    balances: { mode_of_payment: string; closing_amount: number }[],
  ) => Promise<void>;
}) {
  const [amounts, setAmounts] = useState<Record<string, string>>({});
  const [error, setError] = useState("");
  const [confirmOpen, setConfirmOpen] = useState(false);
  function dismiss() {
    if (!busy) {
      setConfirmOpen(false);
      setError("");
    }
  }
  const countedAmount = (modeOfPayment: string, expectedAmount: number) =>
    amounts[modeOfPayment] ??
    (requireCount ? "" : formatAmountInput(expectedAmount));

  const blocker = !reachable
    ? "Reconnect to the server before closing this shift."
    : null;

  async function handleClose() {
    if (!preview || busy) return;
    if (blocker || navigator.onLine === false) {
      setError("Reconnect to the server before closing this shift.");
      return;
    }
    if (
      preview.payments.some(
        (row) =>
          !countedAmount(row.mode_of_payment, row.expected_amount).trim(),
      )
    ) {
      setError("Enter a counted amount for every payment mode.");
      return;
    }
    const closingBalances = preview.payments.map((row) => ({
      mode_of_payment: row.mode_of_payment,
      closing_amount: parseAmountInput(
        countedAmount(row.mode_of_payment, row.expected_amount),
      ),
    }));
    if (
      closingBalances.some(
        (row) => !Number.isFinite(row.closing_amount) || row.closing_amount < 0,
      )
    ) {
      setError("Enter a valid counted amount for every payment mode.");
      return;
    }
    setError("");
    try {
      await submitCounts(preview.opening_entry, closingBalances);
    } catch (err) {
      setError(
        err instanceof Error ? err.message : "Failed to close POS session",
      );
    }
  }

  const expected =
    preview?.payments.reduce((sum, row) => sum + row.expected_amount, 0) ?? 0;
  const counts =
    preview?.payments.map((row) =>
      countedAmount(row.mode_of_payment, row.expected_amount),
    ) ?? [];
  const complete = counts.every(
    (raw) =>
      raw.trim() &&
      Number.isFinite(parseAmountInput(raw)) &&
      parseAmountInput(raw) >= 0,
  );
  const countedTotal = counts.reduce(
    (sum, raw) => sum + parseAmountInput(raw),
    0,
  );
  return (
    <section className="shift-theme h-full overflow-y-auto bg-background p-4 pb-[84px] lg:p-8">
      <div inert={confirmOpen} className="mx-auto max-w-5xl space-y-5">
        <header className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h1 className="text-2xl font-semibold">Shift overview</h1>
            <p className="text-sm text-on-surface-variant">
              {posProfile} · {preview?.opening_entry}
            </p>
          </div>
          <div className="flex gap-2">
            <Button variant="ghost" onClick={onBack}>
              Back to POS
            </Button>
            {preview && (
              <Button
                className="shift-action"
                disabled={Boolean(blocker) || busy}
                onClick={() => {
                  setError("");
                  setConfirmOpen(true);
                }}
              >
                Close shift
              </Button>
            )}
          </div>
        </header>
        {blocker || loadError || error ? (
          <div
            role="alert"
            className="flex items-center gap-2 rounded-md border border-error bg-error-container p-3 text-sm text-on-error-container"
          >
            <AlertCircle className="size-4 shrink-0" />
            {blocker || loadError || error}
            {loadError && !preview && (
              <Button variant="ghost" onClick={refresh}>
                Retry
              </Button>
            )}
          </div>
        ) : null}

        {loading ? (
          <p className="py-12 text-center text-sm text-on-surface-variant">
            Loading shift totals...
          </p>
        ) : null}
        {preview ? (
          <>
            {preview.cash_drop_controls && (
              <ShiftCashActions
                key={preview.opening_entry}
                preview={preview}
                controls={preview.cash_drop_controls}
                currency={currency}
                refresh={refresh}
                disabled={!reachable || busy}
              />
            )}
            {Boolean(preview.cash_drops?.length) && (
              <p className="text-sm">
                Cash handed over:{" "}
                <strong>
                  {money(
                    preview.cash_drops!.reduce(
                      (total, row) => total + Number(row.amount),
                      0,
                    ),
                    currency,
                  )}
                </strong>{" "}
                · {preview.cash_drops!.length} handover(s). Already deducted
                from expected cash.
              </p>
            )}
            <div>
              <Button variant="ghost" onClick={refresh}>
                <RefreshCw className="mr-2 size-4" />
                Refresh totals
              </Button>
            </div>
            <div className="grid gap-3 sm:grid-cols-3">
              <Summary label="Invoices" value={String(preview.invoice_count)} />
              <Summary
                label="Net sales"
                value={money(preview.net_total, currency)}
              />
              <Summary
                label="Grand total"
                value={money(preview.grand_total, currency)}
              />
            </div>
            {preview.payment_activity ? (
              <div className="rounded-lg border border-outline-variant bg-surface-container-low p-4">
                <h3 className="font-semibold">Shift payment activity</h3>
                <p className="mt-1 text-xs text-on-surface-variant">
                  Credit sales are reported as sales but only their deposits are
                  included in cash received. Reconciled credits are allocations
                  only.
                </p>
                <div className="mt-3 grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
                  <Summary
                    label="Checkout collections"
                    value={money(
                      preview.payment_activity.sales_collected,
                      currency,
                    )}
                  />
                  <Summary
                    label="Credit sales"
                    value={money(
                      preview.payment_activity.credit_sales,
                      currency,
                    )}
                  />
                  <Summary
                    label="Credit outstanding"
                    value={money(
                      preview.payment_activity.credit_outstanding,
                      currency,
                    )}
                  />
                  <Summary
                    label="Old invoice payments"
                    value={money(
                      preview.payment_activity.outstanding_invoice_payments,
                      currency,
                    )}
                  />
                  <Summary
                    label="Customer advances"
                    value={money(
                      preview.payment_activity.customer_advances,
                      currency,
                    )}
                  />
                  <Summary
                    label="Credits reconciled"
                    value={money(
                      preview.payment_activity.reconciled_existing_credits,
                      currency,
                    )}
                  />
                  <Summary
                    label="Cash received"
                    value={money(
                      preview.payment_activity.cash_received,
                      currency,
                    )}
                  />
                </div>
              </div>
            ) : null}
            <div className="rounded-lg border border-outline-variant bg-surface-container-low p-4">
              <div className="flex items-center justify-between gap-3">
                <div>
                  <h3 className="font-semibold">Sales in this shift</h3>
                  <p className="text-xs text-on-surface-variant">
                    Invoices included in this closing reconciliation.
                  </p>
                </div>
                <span className="text-sm font-medium">
                  {preview.invoice_count} total
                </span>
              </div>
              {preview.invoices?.length ? (
                <div className="mt-3 overflow-x-auto">
                  <table className="w-full min-w-[640px] text-left text-sm">
                    <thead className="text-xs text-on-surface-variant">
                      <tr className="border-b border-outline-variant">
                        <th className="px-2 py-2 font-medium">Invoice</th>
                        <th className="px-2 py-2 font-medium">Date / time</th>
                        <th className="px-2 py-2 font-medium">Customer</th>
                        <th className="px-2 py-2 text-right font-medium">
                          Total
                        </th>
                      </tr>
                    </thead>
                    <tbody>
                      {preview.invoices.map((invoice) => (
                        <tr
                          key={`${invoice.doctype}:${invoice.name}`}
                          className="border-b border-outline-variant last:border-0"
                        >
                          <td className="px-2 py-2 font-medium">
                            {invoice.name}
                            {invoice.is_return ? " (Return)" : ""}
                          </td>
                          <td className="px-2 py-2 text-on-surface-variant">
                            {invoice.posting_date} {invoice.posting_time || ""}
                          </td>
                          <td className="px-2 py-2 text-on-surface-variant">
                            {invoice.customer || "-"}
                          </td>
                          <td className="px-2 py-2 text-right font-medium">
                            {money(invoice.grand_total, currency)}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              ) : (
                <p className="mt-3 rounded-md bg-surface p-3 text-sm text-on-surface-variant">
                  No submitted VunaPOS invoices belong to this opening session
                  yet.
                </p>
              )}
            </div>
          </>
        ) : null}
      </div>
      {confirmOpen && preview && (
        <ShiftDialog label="Close your shift" onDismiss={dismiss}>
          <ShiftFrame
            compact
            stickyFooter
            cashier={preview.cashier_full_name || undefined}
            title="Close your shift"
            description="Confirm your counted amounts to end this shift."
            hideMobileDescription
            back={
              <Button
                variant="ghost"
                className="max-sm:size-11 max-sm:shrink-0 max-sm:bg-transparent max-sm:p-0 max-sm:text-xl"
                disabled={busy}
                aria-label="Dismiss close shift"
                onClick={dismiss}
              >
                ×
              </Button>
            }
            footer={
              <div className="w-full space-y-2 sm:space-y-0">
                <p id="shift-close-consequence" className="text-center text-xs text-on-surface-variant sm:hidden">This ends your shift.</p>
                <Button
                  className="shift-action w-full"
                  aria-describedby="shift-close-consequence"
                  disabled={busy || Boolean(blocker)}
                  onClick={handleClose}
                >
                  {busy ? "Closing…" : "Close shift"}
                </Button>
              </div>
            }
          >
            <ShiftProfileField value={posProfile} />
            {preview ? (
              <div className="space-y-3 text-sm">
                {blocker || error ? (
                  <div
                    role="alert"
                    className="flex gap-2 rounded-md border border-error bg-error-container p-3 text-on-error-container"
                  >
                    <AlertCircle className="size-4 shrink-0" />
                    <span>{blocker || error}</span>
                  </div>
                ) : null}
                <h2 className="font-semibold">Closing balances</h2>
                <ShiftBalanceList>
                  {preview.payments.map((row) => {
                    const rawAmount = countedAmount(
                      row.mode_of_payment,
                      row.expected_amount,
                    );
                    const counted = parseAmountInput(rawAmount);
                    const difference =
                      rawAmount?.trim() && Number.isFinite(counted)
                        ? counted - row.expected_amount
                        : null;
                    return (
                      <ShiftBalanceCard
                        key={row.mode_of_payment}
                        name={row.mode_of_payment}
                        detail={
                          <>
                            Expected {money(row.expected_amount, currency)}
                            <br className="hidden sm:block" /><span className="sm:hidden"> · </span>
                            <span
                              className={
                                difference !== null &&
                                Math.abs(difference) >= 0.005
                                  ? "text-error"
                                  : ""
                              }
                            >
                              {difference === null
                                ? "Awaiting count"
                                : Math.abs(difference) < 0.005
                                  ? "Matched"
                                  : money(Math.abs(difference), currency) +
                                    (difference < 0 ? " short" : " over")}
                            </span>
                          </>
                        }
                      >
                        <ShiftMoneyInput
                          fill
                          disabled={busy}
                          currency={currency}
                          inputMode="decimal"
                          aria-label={row.mode_of_payment + " counted amount"}
                          placeholder="Counted amount"
                          value={rawAmount}
                          onChange={(event) =>
                            setAmounts((current) => ({
                              ...current,
                              [row.mode_of_payment]: requireCount
                                ? event.target.value
                                : formatAmountInput(event.target.value),
                            }))
                          }
                        />
                      </ShiftBalanceCard>
                    );
                  })}
                </ShiftBalanceList>
                <dl className="grid gap-1 border-t border-outline-variant pt-3 tabular-nums sm:flex sm:flex-wrap sm:justify-between sm:gap-2">
                  <div className="flex justify-between gap-2 font-semibold">
                    <dt>Total counted</dt>
                    <dd className="min-w-0 break-words text-right">{complete ? money(countedTotal, currency) : "Awaiting count"}</dd>
                  </div>
                  <div className="flex justify-between gap-2">
                    <dt>Difference</dt>
                    <dd className="min-w-0 break-words text-right">{complete ? money(countedTotal - expected, currency) : "—"}</dd>
                  </div>
                </dl>
              </div>
            ) : null}
          </ShiftFrame>
        </ShiftDialog>
      )}
    </section>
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

function money(value: number, currency?: string) {
  return formatCurrency(value, currency);
}

function parseAmountInput(value: string) {
  return Number(value.replace(/,/g, ""));
}

function formatAmountInput(value: string | number) {
  const normalized = String(value)
    .replace(/,/g, "")
    .replace(/[^\d.]/g, "");
  if (!normalized) return "";
  const [integer, ...decimalParts] = normalized.split(".");
  const decimal = decimalParts.join("");
  const formattedInteger = integer
    ? Number(integer).toLocaleString(undefined, { maximumFractionDigits: 0 })
    : "0";
  return decimalParts.length
    ? `${formattedInteger}.${decimal}`
    : formattedInteger;
}
