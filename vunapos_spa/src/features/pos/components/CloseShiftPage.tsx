import { useMemo, useRef, useState } from "react";
import { AlertCircle } from "lucide-react";
import { useFrappeGetCall, useFrappePostCall } from "frappe-react-sdk";

import type { POSClosingPreviewDTO, POSSessionDTO } from "../types";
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
import { ShiftOverview } from "./ShiftOverview";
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
  status?: POSSessionDTO["status"];
  posProfile: string;
  currency?: string;
  onBack: () => void;
};

export function CloseShiftPage({
  status,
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
      status={status}
      posProfile={posProfile}
      currency={currency}
      onBack={onBack}
      preview={preview}
      loadError={loadError}
      loading={previewCall.isLoading}
      refreshing={previewCall.isValidating}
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
  status,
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
  refreshing = false,
}: CloseShiftPageProps & {
  preview: POSClosingPreviewDTO | null;
  loadError?: string;
  loading: boolean;
  busy: boolean;
  reachable: boolean;
  refresh: () => void;
  requireCount?: boolean;
  refreshing?: boolean;
  submitCounts: (
    opening: string,
    balances: { mode_of_payment: string; closing_amount: number }[],
  ) => Promise<void>;
}) {
  const [amounts, setAmounts] = useState<Record<string, string>>({});
  const [error, setError] = useState("");
  const [confirmOpen, setConfirmOpen] = useState(false);
  const [attempted, setAttempted] = useState(false);
  const balanceFields = useRef<HTMLDivElement>(null);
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
    if (preview.can_close === false) {
      setError("Resolve the sales needing attention before closing this shift.");
      return;
    }
    if (blocker || navigator.onLine === false) {
      setError(blocker || "Reconnect to the server before closing this shift.");
      return;
    }
    setAttempted(true);
    requestAnimationFrame(() => {
      const first = balanceFields.current?.querySelector<HTMLElement>('[aria-invalid="true"]');
      first?.scrollIntoView?.({block:"center"});
      first?.focus();
    });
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
    <section className="shift-theme shift-overview-shell h-full min-h-0">
      <div inert={confirmOpen} className="h-full">
        <ShiftOverview
          profile={posProfile} preview={preview} currency={currency} status={status}
          loading={loading} refreshing={refreshing} disabled={Boolean(blocker) || busy}
          onBack={onBack} onRefresh={refresh}
          onClose={() => { setError(""); setConfirmOpen(true); }}
          notice={blocker || loadError || error ? <div role="alert" className="flex flex-wrap items-center gap-2 rounded-md border border-error bg-error-container p-3 text-sm text-on-error-container">
            <AlertCircle className="size-4 shrink-0" />{blocker || loadError || error}
            {loadError && !preview && <Button variant="ghost" onClick={refresh}>Retry</Button>}
          </div> : null}
          cashOperations={preview && (preview.cash_drop_controls || preview.cash_drops?.length) ? <>
            {preview.cash_drop_controls && <ShiftCashActions key={preview.opening_entry} preview={preview} controls={preview.cash_drop_controls} currency={currency} refresh={refresh} disabled={!reachable || busy} />}
            {Boolean(preview.cash_drops?.length) && <p className="text-xs text-on-surface-variant">
              Cash handed over: <strong>{money(preview.cash_drops!.reduce((total, row) => total + Number(row.amount), 0), currency)}</strong> · {preview.cash_drops!.length} handover(s). Already deducted from expected cash.
            </p>}
          </> : null}
        />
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
                  disabled={busy || Boolean(blocker) || preview.can_close === false}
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
                <div ref={balanceFields}><ShiftBalanceList>
                  {preview.payments.map((row) => {
                    const rawAmount = countedAmount(
                      row.mode_of_payment,
                      row.expected_amount,
                    );
                    const counted = parseAmountInput(rawAmount);
                    const invalid = attempted && (!rawAmount.trim() || !Number.isFinite(counted) || counted < 0);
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
                          aria-invalid={invalid || undefined}
                          aria-describedby={invalid ? `closing-${encodeURIComponent(row.mode_of_payment)}-error` : undefined}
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
                        {invalid && <p id={`closing-${encodeURIComponent(row.mode_of_payment)}-error`} role="alert" className="text-xs text-error">Enter a valid counted amount of zero or more.</p>}
                      </ShiftBalanceCard>
                    );
                  })}
                </ShiftBalanceList></div>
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
