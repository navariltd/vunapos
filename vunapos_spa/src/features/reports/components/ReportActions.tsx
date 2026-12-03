import { useState } from "react";
import { AlertCircle, Download, FileSpreadsheet, Printer } from "lucide-react";

import { Button } from "../../../components/ui/Button";
import {
  downloadNativeReportExport,
  downloadNativeReportPdf,
  type NativeExportFormat,
  type PdfOrientation,
} from "../../../services/reportOutputs";
import type { ReportCapability, ReportKey } from "../types";

type ReportActionsProps = {
  reportKey: ReportKey;
  capability: ReportCapability;
  appliedFilters: Record<string, unknown> | null;
  disabled?: boolean;
  isStale?: boolean;
  isReachable: boolean;
};

export function ReportActions({
  reportKey,
  capability,
  appliedFilters,
  disabled = false,
  isStale = false,
  isReachable,
}: ReportActionsProps) {
  const [busy, setBusy] = useState<string | null>(null);
  const [orientation, setOrientation] = useState<PdfOrientation>("Landscape");
  const [feedback, setFeedback] = useState<{ type: "error" | "info"; text: string } | null>(
    null,
  );

  if (!capability.can_export && !capability.can_print) {
    return null;
  }

  const actionsBlocked =
    disabled || !appliedFilters || !isReachable || Boolean(busy);

  async function handleExport(format: NativeExportFormat) {
    if (!appliedFilters) return;
    setBusy(format);
    setFeedback(null);
    try {
      const { filename } = await downloadNativeReportExport({
        reportKey,
        format,
        filters: appliedFilters,
      });
      setFeedback({
        type: "info",
        text: `Downloaded ${filename} using applied filters (live server rerun).`,
      });
    } catch (err) {
      setFeedback({
        type: "error",
        text: err instanceof Error ? err.message : `Failed to export ${format}.`,
      });
    } finally {
      setBusy(null);
    }
  }

  async function handlePdf() {
    if (!appliedFilters) return;
    setBusy("PDF");
    setFeedback(null);
    try {
      const { filename, openedInTab } = await downloadNativeReportPdf({
        reportKey,
        filters: appliedFilters,
        orientation,
      });
      setFeedback({
        type: "info",
        text: openedInTab
          ? `Opened ${filename} in PDF viewer (live server rerun). Use the viewer print control to print.`
          : `Downloaded ${filename} (live server rerun). Open it to print.`,
      });
    } catch (err) {
      setFeedback({
        type: "error",
        text: err instanceof Error ? err.message : "Failed to generate PDF.",
      });
    } finally {
      setBusy(null);
    }
  }

  return (
    <div className="space-y-2">
      <div className="flex flex-wrap items-center gap-2">
        {capability.can_export ? (
          <>
            <Button
              size="sm"
              variant="secondary"
              disabled={actionsBlocked}
              onClick={() => void handleExport("CSV")}
            >
              <Download className="mr-1.5 size-3.5" />
              {busy === "CSV" ? "Exporting CSV..." : "Export CSV"}
            </Button>
            <Button
              size="sm"
              variant="secondary"
              disabled={actionsBlocked}
              onClick={() => void handleExport("Excel")}
            >
              <FileSpreadsheet className="mr-1.5 size-3.5" />
              {busy === "Excel" ? "Exporting Excel..." : "Export Excel"}
            </Button>
          </>
        ) : null}

        {capability.can_print ? (
          <div className="inline-flex items-center gap-1.5">
            <select
              aria-label="PDF orientation"
              value={orientation}
              onChange={(e) => setOrientation(e.target.value as PdfOrientation)}
              disabled={actionsBlocked}
              className="h-8 rounded-md border border-outline-variant bg-surface px-2 text-xs text-on-surface"
            >
              <option value="Landscape">Landscape PDF</option>
              <option value="Portrait">Portrait PDF</option>
            </select>
            <Button
              size="sm"
              variant="secondary"
              disabled={actionsBlocked}
              onClick={() => void handlePdf()}
            >
              <Printer className="mr-1.5 size-3.5" />
              {busy === "PDF" ? "Generating PDF..." : "Print / PDF"}
            </Button>
          </div>
        ) : null}
      </div>

      {appliedFilters ? (
        <p className="text-[11px] text-on-surface-variant">
          Native exports and PDFs rerun live on the server for the applied filters
          {isStale ? " (run report first to include your latest filter edits)" : ""} and may
          differ from the snapshot on screen if newer transactions occurred.
        </p>
      ) : null}

      {feedback ? (
        <div
          role={feedback.type === "error" ? "alert" : "status"}
          className={
            feedback.type === "error"
              ? "flex items-center gap-2 rounded-md border border-error bg-error-container px-3 py-2 text-xs text-on-error-container"
              : "rounded-md border border-outline-variant bg-surface px-3 py-2 text-xs text-on-surface-variant"
          }
        >
          {feedback.type === "error" ? (
            <AlertCircle className="size-3.5 shrink-0" />
          ) : null}
          <span>{feedback.text}</span>
        </div>
      ) : null}
    </div>
  );
}
