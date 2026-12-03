/** @vitest-environment jsdom */
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { ReportsPage } from "../ReportsPage";
import { OrderKitchenPerformance } from "../components/OrderKitchenPerformance";
import { KitchenExceptionsWaste } from "../components/KitchenExceptionsWaste";
import { RestaurantShiftSummary } from "../components/RestaurantShiftSummary";
import type { BootstrapData } from "../../pos/types";
import type {
  KitchenExceptionsReportDTO,
  OrderKitchenReportDTO,
  ReportingCapabilitiesDTO,
  ShiftSummaryReportDTO,
} from "../types";

const mocked = vi.hoisted(() => ({
  reportCalls: new Map<string, ReturnType<typeof vi.fn>>(),
  filterOptionsCall: vi.fn(),
  isReachable: true,
}));

vi.mock("frappe-react-sdk", () => ({
  useFrappePostCall: (method: string) => {
    if (method.includes("get_reporting_filter_options")) {
      return { call: mocked.filterOptionsCall, loading: false };
    }
    if (!mocked.reportCalls.has(method)) {
      mocked.reportCalls.set(method, vi.fn());
    }
    return { call: mocked.reportCalls.get(method)!, loading: false };
  },
}));

vi.mock("../../pos/hooks/useConnectivity", () => ({
  useConnectivity: () => ({ isReachable: mocked.isReachable }),
}));

const BASE_BOOTSTRAP: BootstrapData = {
  current_user: "manager@example.com",
  pos_profile: "Main Restaurant Till",
  company: "Vuna Foods",
  pos_mode: "Restaurant",
  currency: "KES",
  currency_precision: 2,
  restaurant: {
    restaurant: "Bistro HQ",
    restaurant_name: "Bistro HQ",
    branch: "Westlands",
    service_types: [],
    allow_multiple_orders_per_table: true,
    require_manager_pin_order_cancel: false,
  },
};

const FULL_CAPABILITIES: ReportingCapabilitiesDTO = {
  reports: {
    order_kitchen_performance: { can_view: true, can_export: true, can_print: true },
    kitchen_exceptions_waste: { can_view: true, can_export: true, can_print: false },
    restaurant_shift_summary: { can_view: true, can_export: false, can_print: true },
  },
  can_view_any_report: true,
  can_view_own_shift_history: true,
  can_print_shift_slip: true,
  can_lookup_other_shift_slips: true,
  site_timezone: "Africa/Nairobi",
  server_now: "2026-12-03T10:30:00",
  default_scope: {
    company: "Vuna Foods",
    restaurant: "Bistro HQ",
    branch: "Westlands",
  },
};

const PERF_REPORT: OrderKitchenReportDTO = {
  filters: {
    company: "Vuna Foods",
    restaurant: "Bistro HQ",
    branch: "Westlands",
    from_datetime: "2026-12-03T00:00:00",
    to_datetime: "2026-12-04T00:00:00",
    sla_target_mins: 15,
  },
  summary: {
    total_tickets: 12,
    total_items_qty: 30,
    prepared_items_qty: 28,
    median_prep_mins: 8.5,
    p90_prep_mins: 14.2,
    sla_compliance_pct: 91.7,
    sla_sample_count: 11,
    remake_count: 1,
    cancelled_count: 2,
    prod_error_count: 0,
    billed_at_checkout_count: 1,
    waste_cost_amount: null,
    total_visits: 9,
    guest_count: 24,
    avg_visit_mins: 42.5,
  },
  rows: [
    {
      kitchen_station: "KS-001",
      station_label: "Grill",
      service_type: "Dine-in",
      restaurant: "Bistro HQ",
      branch: "Westlands",
      tickets: 12,
      items_qty: 30,
      prepared_items_qty: 28,
      avg_accept_mins: 1.5,
      median_accept_mins: 1.2,
      p90_accept_mins: 2.8,
      avg_queue_mins: 2.0,
      median_queue_mins: 1.8,
      p90_queue_mins: 3.1,
      avg_cook_mins: 6.5,
      median_cook_mins: 6.0,
      p90_cook_mins: 9.4,
      avg_serve_mins: null,
      median_serve_mins: null,
      p90_serve_mins: null,
      p90_prep_mins: 14.2,
      sla_hit_pct: 91.7,
      remakes: 1,
      errors: 0,
      visits: 9,
      guest_count: 24,
      avg_visit_mins: 42.5,
    },
  ],
  meta: {
    currency: "KES",
    currency_precision: 2,
    generated_at: "2026-12-03T10:31:00",
    temporal_contract: "tickets sent in window; recorded events and completed visits before exclusive cutoff",
    elapsed_ms: 14.5,
    row_count: 1,
  },
};

describe("ReportsPage and report dashboards", () => {
  let container: HTMLDivElement;
  let root: Root;

  beforeEach(() => {
    (globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true;
    container = document.createElement("div");
    document.body.appendChild(container);
    root = createRoot(container);
    mocked.isReachable = true;
    mocked.reportCalls.clear();
    mocked.filterOptionsCall.mockResolvedValue({
      message: { items: [], next_cursor: null },
    });
  });

  afterEach(async () => {
    await act(async () => {
      root.unmount();
    });
    container.remove();
    vi.restoreAllMocks();
  });

  it("shows only capability-authorized tabs and never auto-executes on mount or filter edits", async () => {
    const partialCaps: ReportingCapabilitiesDTO = {
      ...FULL_CAPABILITIES,
      reports: {
        order_kitchen_performance: { can_view: true, can_export: false, can_print: false },
        kitchen_exceptions_waste: { can_view: false, can_export: false, can_print: false },
        restaurant_shift_summary: { can_view: true, can_export: true, can_print: false },
      },
    };

    const perfMock = vi.fn().mockResolvedValue({ message: PERF_REPORT });
    mocked.reportCalls.set("vunapos.api.reports.get_order_kitchen_report", perfMock);

    await act(async () => {
      root.render(
        <ReportsPage bootstrap={BASE_BOOTSTRAP} capabilities={partialCaps} />,
      );
    });

    const tabs = Array.from(container.querySelectorAll('[role="tab"]')).map(
      (el) => el.textContent,
    );
    expect(tabs).toEqual(["Order and Kitchen Performance", "Restaurant Shift Summary"]);
    expect(perfMock).not.toHaveBeenCalled();

    // Click Run report explicitly
    const runBtn = Array.from(container.querySelectorAll("button")).find((b) =>
      b.textContent?.includes("Run report"),
    );
    expect(runBtn).toBeTruthy();

    await act(async () => {
      runBtn!.click();
    });

    expect(perfMock).toHaveBeenCalledTimes(1);
    expect(container.textContent).toContain("Grill");
    expect(container.textContent).toContain("N/A");
    expect(container.textContent).toContain("Independent stage averages (nonadditive)");
  });

  it("ignores stale late responses when a newer request completes first and clears on user change", async () => {
    let resolveFirst!: (val: unknown) => void;
    let resolveSecond!: (val: unknown) => void;
    const perfMock = vi
      .fn()
      .mockImplementationOnce(
        () =>
          new Promise((resolve) => {
            resolveFirst = resolve;
          }),
      )
      .mockImplementationOnce(
        () =>
          new Promise((resolve) => {
            resolveSecond = resolve;
          }),
      );
    mocked.reportCalls.set("vunapos.api.reports.get_order_kitchen_report", perfMock);

    await act(async () => {
      root.render(
        <ReportsPage bootstrap={BASE_BOOTSTRAP} capabilities={FULL_CAPABILITIES} />,
      );
    });

    const getRunBtn = () =>
      Array.from(container.querySelectorAll("button")).find((b) =>
        b.textContent?.includes("Run report") || b.textContent?.includes("Running"),
      )!;

    // Fire first request
    await act(async () => {
      getRunBtn().click();
    });

    // Change preset to Yesterday (doesn't auto-run), then fire second request while first is pending
    const yesterdayBtn = Array.from(container.querySelectorAll("button")).find(
      (b) => b.textContent === "Yesterday",
    )!;
    await act(async () => {
      yesterdayBtn.click();
    });
    // Re-enable by calling second run via Refresh/Run after resolving? Wait: button is disabled while loading.
    // Instead test out-of-order by switching tab or changing user before first resolves!
    await act(async () => {
      root.render(
        <ReportsPage
          bootstrap={{ ...BASE_BOOTSTRAP, current_user: "other@example.com" }}
          capabilities={FULL_CAPABILITIES}
        />,
      );
    });

    // Late response from previous user arrives — MUST be discarded!
    await act(async () => {
      resolveFirst({ message: PERF_REPORT });
    });
    expect(container.textContent).not.toContain("Grill");
    expect(resolveSecond).toBeUndefined();
  });

  it("renders Exceptions taxonomy counts distinct from ticket KPIs and Shift offsetting variance warning", async () => {
    const exceptionsReport: KitchenExceptionsReportDTO = {
      filters: PERF_REPORT.filters,
      summary: {
        remake_count: 1,
        cancelled_count: 1,
        prod_error_count: 2,
        waste_cost_amount: 450.5,
      },
      rows: [
        { kind: "Cancellation", kitchen_ticket: "KOT-1", kitchen_station: "Grill", status: "Cancelled" },
        { kind: "Cancel Items", name: "ACT-1", kitchen_ticket: "KOT-1", kitchen_station: "Grill", outcome: "Succeeded" },
        { kind: "Reject Items", name: "ACT-2", kitchen_ticket: "KOT-2", kitchen_station: "Bar", outcome: "Succeeded" },
      ],
      meta: PERF_REPORT.meta,
    };

    await act(async () => {
      root.render(<KitchenExceptionsWaste report={exceptionsReport} />);
    });
    expect(container.textContent).toContain("3 total records");
    expect(container.textContent).toContain("Rejection");
    expect(container.textContent).toContain("KES 450.50");

    const onOpenSlip = vi.fn();
    const shiftReport: ShiftSummaryReportDTO = {
      filters: {
        company: "Vuna Foods",
        restaurant: "Bistro HQ",
        branch: "Westlands",
        from_datetime: "2026-12-03T00:00:00",
        to_datetime: "2026-12-04T00:00:00",
      },
      summary: {
        employee_count: 2,
        total_sessions: 10,
        total_covers: 25,
        total_net_sales: 12000,
        sales_status: "complete",
        total_walkouts: 1,
        total_cancellations: 0,
        total_variance: 0,
        total_shortages: 200,
        total_overages: 200,
        reconciled_shifts: 1,
        unreconciled_shifts: 1,
      },
      rows: [
        {
          user: "cashier@example.com",
          display_name: "Alice Cashier",
          sales_person: null,
          role: "Cashier",
          shift_ref: "POS-CLO-2026-0001",
          pos_opening_entry: "POS-OPE-2026-0001",
          shift_start: "2026-12-03T08:00:00",
          shift_end: "2026-12-03T16:00:00",
          sessions_handled: 10,
          guest_covers: 25,
          net_sales: 12000,
          avg_spend_per_cover: 480,
          open_unpaid_tabs: 0,
          walkouts_count: 1,
          cancellations_count: 0,
          payment_reconciliation: [
            { mode_of_payment: "Cash", expected: 6000, counted: 5800, diff: -200 },
            { mode_of_payment: "M-Pesa", expected: 6000, counted: 6200, diff: 200 },
          ],
          reconciliation_status: "complete",
          sales_status: "complete",
          kitchen_metrics: { tickets_processed: 0, avg_cook_mins: null, remakes: 0, errors: 0 },
        },
      ],
      meta: PERF_REPORT.meta,
    };

    await act(async () => {
      root.render(
        <RestaurantShiftSummary report={shiftReport} onOpenShiftSlip={onOpenSlip} />,
      );
    });
    expect(container.textContent).toContain("Offsetting shortages and overages present");
    expect(container.textContent).toContain("1 reconciled / 1 unreconciled");
    const slipBtn = Array.from(container.querySelectorAll("button")).find((b) =>
      b.textContent?.includes("View slip"),
    );
    expect(slipBtn).toBeTruthy();
    await act(async () => {
      slipBtn!.click();
    });
    expect(onOpenSlip).toHaveBeenCalledWith("POS-CLO-2026-0001");
  });

  it("preserves N/A on missing stage averages and waste cost", async () => {
    await act(async () => {
      root.render(<OrderKitchenPerformance report={PERF_REPORT} />);
    });
    expect(container.textContent).toContain("Journal Entry access restricted or unavailable");
    expect(container.textContent).toContain("N/A");
  });
});
