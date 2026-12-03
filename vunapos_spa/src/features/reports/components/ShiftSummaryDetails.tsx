import { useState } from "react";
import { AlertCircle, ArrowLeft, Printer, RefreshCw } from "lucide-react";
import { useFrappeGetCall, useFrappePostCall } from "frappe-react-sdk";

import { Button } from "../../../components/ui/Button";
import { printHtml } from "../../../lib/printHtml";
import {
  extractFrappeErrorMessage,
  renderShiftCloseSlip,
  unwrapFrappeMessage,
  vunaMethods,
} from "../../../services/vunaApi";
import { useConnectivity } from "../../pos/hooks/useConnectivity";
import {
  formatNumber,
  formatReportMoney,
  formatTimestamp,
  varianceTone,
} from "../reportDefinitions";
import type { ShiftCloseSlipDTO } from "../types";

type ShiftSummaryDetailsProps = {
  summary: ShiftCloseSlipDTO;
  currencyPrecision?: number;
  canPrint?: boolean;
  onPrinted?: () => void;
};

export function ShiftSummaryDetails({
  summary,
  currencyPrecision = 2,
  canPrint = false,
  onPrinted,
}: ShiftSummaryDetailsProps) {
  const { isReachable } = useConnectivity();
  const renderCall = useFrappePostCall<unknown>(vunaMethods.renderShiftCloseSlip);
  const [printError, setPrintError] = useState<string | null>(null);
  const [printAttempted, setPrintAttempted] = useState(false);

  const isFinalized =
    summary.summary_state === "finalized" && Boolean(summary.pos_closing_entry);
  const shortages = summary.payment_reconciliation.reduce(
    (sum, p) => sum + (typeof p.diff === "number" && p.diff < 0 ? -p.diff : 0),
    0,
  );
  const overages = summary.payment_reconciliation.reduce(
    (sum, p) => sum + (typeof p.diff === "number" && p.diff > 0 ? p.diff : 0),
    0,
  );
  const tone = varianceTone(summary.total_variance, shortages, overages);
  const hasOffsettingZero =
    summary.total_variance === 0 && (shortages > 0 || overages > 0);

  async function handlePrint() {
    if (!isFinalized || !summary.pos_closing_entry || !canPrint) return;
    if (!isReachable || (typeof navigator !== "undefined" && navigator.onLine === false)) {
      setPrintError("Live connection is required to render and print the shift slip.");
      return;
    }
    setPrintError(null);
    try {
      const rendered = await renderShiftCloseSlip(
        renderCall.call,
        summary.pos_closing_entry,
      );
      printHtml(rendered.html);
      setPrintAttempted(true);
      onPrinted?.();
    } catch (err) {
      setPrintError(
        extractFrappeErrorMessage(err, "Unable to render the Shift Summary Slip."),
      );
    }
  }

  return (
    <div className="space-y-4 rounded-lg border border-outline-variant bg-surface-container-low p-4">
      <div className="flex flex-wrap items-start justify-between gap-3 border-b border-outline-variant pb-3">
        <div>
          <div className="flex flex-wrap items-center gap-2">
            <h3 className="text-base font-semibold text-on-surface">
              {isFinalized ? "Finalized Shift Summary" : "Provisional Restaurant Shift Preview"}
            </h3>
            <span className="rounded-full border border-outline-variant bg-surface px-2 py-0.5 text-[11px] font-medium uppercase text-on-surface-variant">
              {summary.summary_state}
            </span>
          </div>
          <p className="mt-1 text-xs text-on-surface-variant">
            {summary.company} · {summary.restaurant} · {summary.branch} · {summary.pos_profile}
          </p>
          <p className="mt-0.5 text-xs text-on-surface-variant">
            {summary.pos_closing_entry ? `Closing: ${summary.pos_closing_entry} · ` : ""}
            Opening: {summary.pos_opening_entry} · Staff: {summary.display_name}
            {summary.roles.length ? ` (${summary.roles.join(", ")})` : ""}
          </p>
          <p className="mt-0.5 text-xs text-on-surface-variant">
            Window: {formatTimestamp(summary.shift_start)} to{" "}
            {formatTimestamp(summary.shift_end)}
          </p>
        </div>

        {isFinalized && canPrint ? (
          <Button
            size="sm"
            variant="secondary"
            disabled={renderCall.loading || !isReachable}
            onClick={() => void handlePrint()}
          >
            <Printer className="mr-1.5 size-4" />
            {renderCall.loading
              ? "Preparing slip..."
              : printAttempted
                ? "Reprint Shift Slip"
                : "Print Shift Slip"}
          </Button>
        ) : null}
      </div>

      {printError ? (
        <div
          role="alert"
          className="flex items-start justify-between gap-2 rounded-md border border-error bg-error-container p-3 text-xs text-on-error-container"
        >
          <div className="flex items-start gap-2">
            <AlertCircle className="mt-0.5 size-4 shrink-0" />
            <span>{printError}</span>
          </div>
          {isFinalized && canPrint ? (
            <Button
              size="sm"
              variant="ghost"
              disabled={renderCall.loading}
              onClick={() => void handlePrint()}
            >
              Retry print
            </Button>
          ) : null}
        </div>
      ) : null}

      {printAttempted ? (
        <p
          role="status"
          className="rounded-md border border-outline-variant bg-surface px-3 py-2 text-xs text-on-surface-variant"
        >
          Print dialog opened for <strong>Shift Summary Slip</strong>. Verify physical
          paper output on your 80mm/A4 printer before leaving the till; reprinting is
          always safe and does not alter the closed shift.
        </p>
      ) : null}

      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <MetricTile
          label="Sessions / Covers"
          value={`${formatNumber(summary.sessions_handled)} / ${formatNumber(summary.guest_covers)}`}
        />
        <MetricTile
          label="Net Sales"
          value={formatReportMoney(
            summary.net_sales,
            summary.currency,
            currencyPrecision,
          )}
        />
        <MetricTile
          label="Average / Cover"
          value={formatReportMoney(
            summary.avg_spend_per_cover,
            summary.currency,
            currencyPrecision,
          )}
        />
        <MetricTile
          label="Walkouts / Cancellations"
          value={`${formatNumber(summary.walkouts_count)} / ${formatNumber(summary.cancellations_count)}`}
        />
      </div>

      <div className="space-y-2">
        <div className="flex flex-wrap items-baseline justify-between gap-2">
          <h4 className="text-sm font-semibold text-on-surface">
            Payment Reconciliation ({summary.currency})
          </h4>
          {isFinalized ? (
            <span
              className={
                tone === "danger"
                  ? "text-xs font-semibold text-error"
                  : tone === "warning"
                    ? "text-xs font-semibold text-amber-700 dark:text-amber-300"
                    : tone === "positive"
                      ? "text-xs font-semibold text-emerald-700 dark:text-emerald-300"
                      : "text-xs text-on-surface-variant"
              }
            >
              Total variance:{" "}
              {formatReportMoney(
                summary.total_variance,
                summary.currency,
                currencyPrecision,
              )}
              {hasOffsettingZero ? " (offsetting discrepancies)" : ""}
            </span>
          ) : (
            <span className="text-xs text-on-surface-variant">
              Provisional preview — counted amounts and variance finalize on close.
            </span>
          )}
        </div>

        {summary.payment_reconciliation.length > 0 ? (
          <div className="overflow-x-auto rounded-md border border-outline-variant bg-surface">
            <table className="w-full text-left text-xs">
              <thead className="border-b border-outline-variant text-on-surface-variant">
                <tr>
                  <th className="px-3 py-2 font-medium">Mode of Payment</th>
                  <th className="px-3 py-2 text-right font-medium">Expected</th>
                  <th className="px-3 py-2 text-right font-medium">Counted</th>
                  <th className="px-3 py-2 text-right font-medium">Variance</th>
                </tr>
              </thead>
              <tbody>
                {summary.payment_reconciliation.map((row) => (
                  <tr
                    key={row.mode_of_payment}
                    className="border-b border-outline-variant last:border-b-0"
                  >
                    <td className="break-words px-3 py-2 font-medium text-on-surface">
                      {row.mode_of_payment}
                    </td>
                    <td className="px-3 py-2 text-right tabular-nums">
                      {formatReportMoney(
                        row.expected,
                        summary.currency,
                        currencyPrecision,
                      )}
                    </td>
                    <td className="px-3 py-2 text-right tabular-nums">
                      {formatReportMoney(
                        row.counted,
                        summary.currency,
                        currencyPrecision,
                      )}
                    </td>
                    <td className="px-3 py-2 text-right tabular-nums font-medium">
                      {formatReportMoney(
                        row.diff,
                        summary.currency,
                        currencyPrecision,
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : (
          <p className="text-xs text-on-surface-variant">
            Reconciliation details unavailable.
          </p>
        )}
      </div>

      <p className="text-[11px] text-on-surface-variant">
        {isFinalized
          ? "Saved closing finances. Restaurant activity is a live permission-scoped read and may change on reprint."
          : "Preview figures are provisional until the shift is submitted and closed."}{" "}
        Generated: {formatTimestamp(summary.generated_at)}
      </p>
    </div>
  );
}

function MetricTile({ label, value }: { label: string; value: string }) {
  return (
    <div className="rounded-md border border-outline-variant bg-surface px-3 py-2.5">
      <p className="text-[11px] text-on-surface-variant">{label}</p>
      <p className="mt-0.5 text-sm font-semibold tabular-nums text-on-surface">
        {value}
      </p>
    </div>
  );
}

type ShiftSlipPageProps = {
  posClosingEntry: string | null;
  canPrint: boolean;
  currencyPrecision?: number;
  onBack: () => void;
};

export function ShiftSlipPage({
  posClosingEntry,
  canPrint,
  currencyPrecision = 2,
  onBack,
}: ShiftSlipPageProps) {
  const { isReachable } = useConnectivity();
  const slipCall = useFrappeGetCall<unknown>(
    vunaMethods.getShiftCloseSlip,
    posClosingEntry ? { pos_closing_entry: posClosingEntry } : {},
    posClosingEntry && isReachable
      ? ["vunapos_shift_close_slip", posClosingEntry]
      : null,
    {
      revalidateOnFocus: false,
      shouldRetryOnError: false,
      keepPreviousData: false,
    },
  );

  let slip: ShiftCloseSlipDTO | null = null;
  let parseError: string | null = null;
  if (slipCall.data) {
    try {
      slip = unwrapFrappeMessage<ShiftCloseSlipDTO>(slipCall.data);
    } catch (err) {
      parseError = extractFrappeErrorMessage(err, "Unable to parse shift slip.");
    }
  }
  const error = !isReachable
    ? "Live connection is required to view a shift slip."
    : slipCall.error
      ? extractFrappeErrorMessage(
          slipCall.error,
          "You are not permitted to view this shift slip or it does not exist.",
        )
      : parseError;

  return (
    <section className="h-full overflow-y-auto overscroll-contain p-4 pb-24 sm:p-6 lg:pb-6">
      <div className="mx-auto max-w-4xl space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <Button size="sm" variant="ghost" onClick={onBack}>
              <ArrowLeft className="mr-1 size-4" />
              Back
            </Button>
            <h1 className="text-lg font-semibold text-on-surface">
              Shift Summary Slip {posClosingEntry ? `· ${posClosingEntry}` : ""}
            </h1>
          </div>
          {posClosingEntry ? (
            <Button
              size="sm"
              variant="secondary"
              disabled={slipCall.isLoading || !isReachable}
              onClick={() => void slipCall.mutate()}
            >
              <RefreshCw className="mr-1.5 size-3.5" />
              Refresh
            </Button>
          ) : null}
        </div>

        {!posClosingEntry ? (
          <div className="rounded-md border border-outline-variant bg-surface-container-low p-6 text-sm text-on-surface-variant">
            No POS Closing Entry specified. Select a shift from Shift History or
            Restaurant Shift Summary.
          </div>
        ) : slipCall.isLoading ? (
          <div className="rounded-md border border-outline-variant bg-surface-container-low p-8 text-center text-sm text-on-surface-variant">
            Loading saved shift slip...
          </div>
        ) : error ? (
          <div
            role="alert"
            className="flex items-start gap-2 rounded-md border border-error bg-error-container p-4 text-sm text-on-error-container"
          >
            <AlertCircle className="mt-0.5 size-4 shrink-0" />
            <span>{error}</span>
          </div>
        ) : slip ? (
          <ShiftSummaryDetails
            summary={slip}
            currencyPrecision={currencyPrecision}
            canPrint={canPrint}
          />
        ) : null}
      </div>
    </section>
  );
}
