import { afterEach, describe, expect, it, vi } from "vitest";

import {
  downloadNativeReportExport,
  downloadNativeReportPdf,
} from "../../../services/reportOutputs";

describe("native report outputs", () => {
  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  it("sends native export_query POST with CSRF token, applied filters, and live-only flags", async () => {
    const fetchMock = vi.fn().mockResolvedValue(
      new Response("col1,col2\n1,2\n", {
        status: 200,
        headers: {
          "content-type": "text/csv; charset=utf-8",
          "content-disposition": 'attachment; filename="order_kitchen.csv"',
        },
      }),
    );
    vi.stubGlobal("fetch", fetchMock);
    vi.stubGlobal("window", { csrf_token: "tok-123", setTimeout: vi.fn() });
    vi.stubGlobal("navigator", { onLine: true });
    vi.stubGlobal("URL", {
      createObjectURL: vi.fn(() => "blob:csv"),
      revokeObjectURL: vi.fn(),
    });
    const click = vi.fn();
    const remove = vi.fn();
    vi.stubGlobal("document", {
      createElement: () => ({ href: "", download: "", rel: "", click, remove }),
      body: { appendChild: vi.fn() },
    });

    const result = await downloadNativeReportExport({
      reportKey: "order_kitchen_performance",
      format: "CSV",
      filters: { company: "Comp A", restaurant: "Rest A", branch: "Branch A" },
    });

    expect(result.filename).toBe("order_kitchen.csv");
    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [url, init] = fetchMock.mock.calls[0];
    expect(url).toBe("/api/method/frappe.desk.query_report.export_query");
    expect(init.method).toBe("POST");
    expect(init.headers["X-Frappe-CSRF-Token"]).toBe("tok-123");
    const params = new URLSearchParams(init.body as string);
    expect(params.get("report_name")).toBe("Order and Kitchen Performance");
    expect(params.get("file_format_type")).toBe("CSV");
    expect(params.get("export_in_background")).toBe("0");
    expect(params.get("ignore_visible_idx")).toBe("1");
    expect(click).toHaveBeenCalledTimes(1);
  });

  it("rejects HTML error pages on export and offline calls", async () => {
    vi.stubGlobal("navigator", { onLine: false });
    await expect(
      downloadNativeReportExport({
        reportKey: "kitchen_exceptions_waste",
        format: "Excel",
        filters: {},
      }),
    ).rejects.toThrow(/Live server connection/i);

    vi.stubGlobal("navigator", { onLine: true });
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue(
        new Response("<html><body>No data to export</body></html>", {
          status: 200,
          headers: { "content-type": "text/html" },
        }),
      ),
    );
    await expect(
      downloadNativeReportExport({
        reportKey: "kitchen_exceptions_waste",
        format: "Excel",
        filters: {},
      }),
    ).rejects.toThrow(/Export could not be generated/i);
  });

  it("posts to download_report_pdf with ignore_prepared_report=1 and validates PDF content-type", async () => {
    const fetchMock = vi.fn().mockResolvedValue(
      new Response(new Uint8Array([37, 80, 68, 70]), {
        status: 200,
        headers: {
          "content-type": "application/pdf",
          "content-disposition": 'inline; filename="shift_summary.pdf"',
        },
      }),
    );
    const openMock = vi.fn(() => ({}));
    vi.stubGlobal("fetch", fetchMock);
    vi.stubGlobal("window", {
      csrf_token: "tok-pdf",
      open: openMock,
      setTimeout: vi.fn(),
    });
    vi.stubGlobal("navigator", { onLine: true });
    vi.stubGlobal("URL", {
      createObjectURL: vi.fn(() => "blob:pdf"),
      revokeObjectURL: vi.fn(),
    });

    const result = await downloadNativeReportPdf({
      reportKey: "restaurant_shift_summary",
      filters: { company: "Comp A" },
      orientation: "Portrait",
    });

    expect(result).toEqual({ filename: "shift_summary.pdf", openedInTab: true });
    const [url, init] = fetchMock.mock.calls[0];
    expect(url).toBe("/api/method/frappe.utils.print_format.download_report_pdf");
    const params = new URLSearchParams(init.body as string);
    expect(params.get("report_name")).toBe("Restaurant Shift Summary");
    expect(params.get("ignore_prepared_report")).toBe("1");
    expect(params.get("orientation")).toBe("Portrait");
    expect(openMock).toHaveBeenCalledWith("blob:pdf", "_blank", "noopener,noreferrer");
  });

  it("surfaces 403 PermissionError cleanly when print permission is denied", async () => {
    vi.stubGlobal("navigator", { onLine: true });
    vi.stubGlobal("window", { csrf_token: "tok" });
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue(
        new Response(
          JSON.stringify({
            exc_type: "PermissionError",
            _server_messages: JSON.stringify([
              JSON.stringify({ message: "You don't have permission to print: POS Opening Entry" }),
            ]),
          }),
          {
            status: 403,
            headers: { "content-type": "application/json" },
          },
        ),
      ),
    );

    await expect(
      downloadNativeReportPdf({
        reportKey: "restaurant_shift_summary",
        filters: {},
      }),
    ).rejects.toThrow(/permission to print/i);
  });
});
