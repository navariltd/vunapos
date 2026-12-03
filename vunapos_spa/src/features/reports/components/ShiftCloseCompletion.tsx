import { AlertCircle, BarChart3, CheckCircle2, History, LogIn } from "lucide-react";

import { Button } from "../../../components/ui/Button";
import type { ShiftCompletionRecord } from "../shiftCompletionStore";
import { ShiftSummaryDetails } from "./ShiftSummaryDetails";

type ShiftCloseCompletionProps = {
  record: ShiftCompletionRecord;
  canPrintShiftSlip: boolean;
  canViewReports: boolean;
  canViewShiftHistory: boolean;
  currencyPrecision?: number;
  onOpenHistory: () => void;
  onOpenReports: () => void;
  onStartNewShift: () => void;
};

export function ShiftCloseCompletion({
  record,
  canPrintShiftSlip,
  canViewReports,
  canViewShiftHistory,
  currencyPrecision = 2,
  onOpenHistory,
  onOpenReports,
  onStartNewShift,
}: ShiftCloseCompletionProps) {
  const isSubmitted = record.status === "Submitted";

  return (
    <section className="h-full overflow-y-auto overscroll-contain p-4 pb-24 sm:p-6 lg:pb-6">
      <div className="mx-auto max-w-4xl space-y-4">
        <div className="rounded-lg border border-emerald-500/40 bg-emerald-500/5 p-5">
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div className="flex items-start gap-3">
              <CheckCircle2 className="mt-0.5 size-6 shrink-0 text-emerald-600 dark:text-emerald-400" />
              <div>
                <h1 className="text-lg font-semibold text-on-surface">
                  {isSubmitted
                    ? "Shift Closed Successfully"
                    : `Shift Closing Recorded (${record.status})`}
                </h1>
                <p className="mt-1 text-sm text-on-surface-variant">
                  Closing Entry <strong>{record.closingEntry}</strong> for{" "}
                  <strong>{record.posProfile}</strong> has been committed. Operational
                  selling is now closed until a new shift is opened.
                </p>
              </div>
            </div>
          </div>

          <div className="mt-4 flex flex-wrap gap-2">
            {canViewShiftHistory ? (
              <Button variant="secondary" onClick={onOpenHistory}>
                <History className="mr-1.5 size-4" />
                My Shift History
              </Button>
            ) : null}
            {canViewReports ? (
              <Button variant="secondary" onClick={onOpenReports}>
                <BarChart3 className="mr-1.5 size-4" />
                Open Reports
              </Button>
            ) : null}
            <Button onClick={onStartNewShift}>
              <LogIn className="mr-1.5 size-4" />
              Open New Shift
            </Button>
          </div>
        </div>

        {record.cacheWarning ? (
          <div
            role="status"
            className="flex items-start gap-2 rounded-md border border-amber-500/40 bg-amber-500/10 p-3 text-xs text-amber-900 dark:text-amber-200"
          >
            <AlertCircle className="mt-0.5 size-4 shrink-0" />
            <span>
              Your shift close succeeded on the server ({record.closingEntry}), but local
              browser session cache could not be updated: {record.cacheWarning}. Do not
              close the shift again.
            </span>
          </div>
        ) : null}

        {!isSubmitted ? (
          <div
            role="status"
            className="flex items-start gap-2 rounded-md border border-amber-500/40 bg-amber-500/10 p-3 text-sm text-amber-900 dark:text-amber-200"
          >
            <AlertCircle className="mt-0.5 size-4 shrink-0" />
            <span>
              This closing entry currently has status <strong>{record.status}</strong>.
              Shift slips can only be printed after the closing entry reaches Submitted
              status.
            </span>
          </div>
        ) : record.shiftSummary ? (
          <ShiftSummaryDetails
            summary={record.shiftSummary}
            currencyPrecision={currencyPrecision}
            canPrint={canPrintShiftSlip}
          />
        ) : (
          <div
            role="status"
            className="flex items-start gap-2 rounded-md border border-outline-variant bg-surface-container-low p-4 text-sm text-on-surface-variant"
          >
            <AlertCircle className="mt-0.5 size-4 shrink-0" />
            <span>
              Your shift has been closed ({record.closingEntry}), but optional shift
              summary details were unavailable ({record.shiftSummaryStatus || "unavailable"}).
              Do not close the shift again — you can retrieve or print the slip later from
              My Shift History.
            </span>
          </div>
        )}
      </div>
    </section>
  );
}
