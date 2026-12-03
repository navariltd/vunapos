import { extractFrappeErrorMessage, VunaApiError } from "./vunaApi";
import type { ReportKey } from "../features/reports/types";

export const NATIVE_REPORT_NAMES: Record<ReportKey, string> = {
  order_kitchen_performance: "Order and Kitchen Performance",
  kitchen_exceptions_waste: "Kitchen Exceptions and Waste",
  restaurant_shift_summary: "Restaurant Shift Summary",
};

export type NativeExportFormat = "CSV" | "Excel";
export type PdfOrientation = "Landscape" | "Portrait";

function getCsrfToken(): string | undefined {
  if (typeof window === "undefined") return undefined;
  return window.csrf_token || window.frappe?.csrf_token;
}

function assertLiveConnectivity() {
  if (typeof navigator !== "undefined" && navigator.onLine === false) {
    throw new VunaApiError(
      "Live server connection is required to export or print reports.",
      "OFFLINE",
    );
  }
}

function parseFilename(contentDisposition: string | null, fallback: string): string {
  if (!contentDisposition) return fallback;
  const utf8Match = contentDisposition.match(/filename\*=UTF-8''([^;\n]+)/i);
  if (utf8Match?.[1]) {
    try {
      return decodeURIComponent(utf8Match[1]).replace(/[/\\]/g, "_");
    } catch {
      // Fall through to ascii match.
    }
  }
  const plainMatch = contentDisposition.match(/filename="?([^";\n]+)"?/i);
  if (plainMatch?.[1]) {
    return plainMatch[1].trim().replace(/[/\\]/g, "_");
  }
  return fallback;
}

async function parseErrorResponse(response: Response, fallback: string): Promise<never> {
  const contentType = response.headers.get("content-type") || "";
  if (contentType.includes("application/json")) {
    try {
      const json = await response.json();
      const message = extractFrappeErrorMessage(json, fallback);
      throw new VunaApiError(message, response.status === 403 ? "PermissionError" : "HTTP_ERROR");
    } catch (err) {
      if (err instanceof VunaApiError) throw err;
    }
  }
  if (response.status === 401 || response.status === 403) {
    throw new VunaApiError(
      "You do not have permission to generate this output, or your session has expired.",
      "PermissionError",
    );
  }
  throw new VunaApiError(`${fallback} (HTTP ${response.status}).`, "HTTP_ERROR");
}

function triggerBlobDownload(blob: Blob, filename: string) {
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement("a");
  anchor.href = url;
  anchor.download = filename;
  anchor.rel = "noopener";
  document.body.appendChild(anchor);
  anchor.click();
  anchor.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 5000);
}

/**
 * Download native Frappe CSV or Excel report export using the applied filters.
 * Live-only execution (`export_in_background=0`, `ignore_visible_idx=1`), subject
 * to native Report access and reference DocType export permission.
 */
export async function downloadNativeReportExport(params: {
  reportKey: ReportKey;
  format: NativeExportFormat;
  filters: Record<string, unknown>;
}): Promise<{ filename: string }> {
  assertLiveConnectivity();
  const reportName = NATIVE_REPORT_NAMES[params.reportKey];
  if (!reportName) {
    throw new VunaApiError("Unsupported report.", "INVALID_REPORT");
  }

  const body = new URLSearchParams();
  body.set("report_name", reportName);
  body.set("file_format_type", params.format);
  body.set("filters", JSON.stringify(params.filters));
  body.set("export_in_background", "0");
  body.set("ignore_visible_idx", "1");
  body.set("include_filters", "1");

  const headers: Record<string, string> = {
    "Content-Type": "application/x-www-form-urlencoded; charset=UTF-8",
    Accept: "*/*",
  };
  const csrf = getCsrfToken();
  if (csrf) headers["X-Frappe-CSRF-Token"] = csrf;

  const response = await fetch("/api/method/frappe.desk.query_report.export_query", {
    method: "POST",
    credentials: "same-origin",
    headers,
    body: body.toString(),
  });

  if (!response.ok) {
    await parseErrorResponse(response, `Failed to export ${params.format}`);
  }

  const contentType = (response.headers.get("content-type") || "").toLowerCase();
  // Frappe may respond with HTML ("No data to export" / login redirect) or JSON error on HTTP 200.
  if (contentType.includes("text/html")) {
    throw new VunaApiError(
      "Export could not be generated (no exportable data or session expired).",
      "INVALID_EXPORT_RESPONSE",
    );
  }
  if (contentType.includes("application/json")) {
    const json = await response.json();
    throw new VunaApiError(
      extractFrappeErrorMessage(json, `Failed to export ${params.format}`),
      "INVALID_EXPORT_RESPONSE",
    );
  }

  const blob = await response.blob();
  if (!blob.size) {
    throw new VunaApiError("Server returned an empty export file.", "EMPTY_EXPORT");
  }
  const ext = params.format === "CSV" ? "csv" : "xlsx";
  const defaultFilename = `${reportName.toLowerCase().replace(/\s+/g, "_")}.${ext}`;
  const filename = parseFilename(response.headers.get("content-disposition"), defaultFilename);
  triggerBlobDownload(blob, filename);
  return { filename };
}

/**
 * Generate and open native Frappe aggregate report PDF via POST.
 * Native server re-authorizes print permission and reruns live report (`ignore_prepared_report=1`).
 */
export async function downloadNativeReportPdf(params: {
  reportKey: ReportKey;
  filters: Record<string, unknown>;
  orientation?: PdfOrientation;
}): Promise<{ filename: string; openedInTab: boolean }> {
  assertLiveConnectivity();
  const reportName = NATIVE_REPORT_NAMES[params.reportKey];
  if (!reportName) {
    throw new VunaApiError("Unsupported report.", "INVALID_REPORT");
  }

  const orientation: PdfOrientation =
    params.orientation === "Portrait" ? "Portrait" : "Landscape";
  const body = new URLSearchParams();
  body.set("report_name", reportName);
  body.set("filters", JSON.stringify(params.filters));
  body.set("orientation", orientation);
  body.set("ignore_prepared_report", "1");

  const headers: Record<string, string> = {
    "Content-Type": "application/x-www-form-urlencoded; charset=UTF-8",
    Accept: "application/pdf, application/json",
  };
  const csrf = getCsrfToken();
  if (csrf) headers["X-Frappe-CSRF-Token"] = csrf;

  const response = await fetch("/api/method/frappe.utils.print_format.download_report_pdf", {
    method: "POST",
    credentials: "same-origin",
    headers,
    body: body.toString(),
  });

  if (!response.ok) {
    await parseErrorResponse(response, "Failed to generate report PDF");
  }

  const contentType = (response.headers.get("content-type") || "").toLowerCase();
  if (!contentType.includes("application/pdf")) {
    if (contentType.includes("application/json")) {
      const json = await response.json();
      throw new VunaApiError(
        extractFrappeErrorMessage(json, "Failed to generate report PDF"),
        "INVALID_PDF_RESPONSE",
      );
    }
    throw new VunaApiError(
      "The server did not return a PDF document. Your session may have expired or print permission may be missing.",
      "INVALID_PDF_RESPONSE",
    );
  }

  const blob = await response.blob();
  if (!blob.size) {
    throw new VunaApiError("Server returned an empty PDF document.", "EMPTY_PDF");
  }
  const defaultFilename = `${reportName.toLowerCase().replace(/\s+/g, "_")}.pdf`;
  const filename = parseFilename(response.headers.get("content-disposition"), defaultFilename);

  const blobUrl = URL.createObjectURL(blob);
  const opened = window.open(blobUrl, "_blank", "noopener,noreferrer");
  if (!opened) {
    // Popup blocked: fall back to clean file download so user can still print via PDF viewer.
    triggerBlobDownload(blob, filename);
    URL.revokeObjectURL(blobUrl);
    return { filename, openedInTab: false };
  }
  window.setTimeout(() => URL.revokeObjectURL(blobUrl), 60_000);
  return { filename, openedInTab: true };
}
