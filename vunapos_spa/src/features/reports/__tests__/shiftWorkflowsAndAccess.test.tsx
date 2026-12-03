/** @vitest-environment jsdom */
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { PosOpeningGate } from "../../../app/PosOpeningGate";
import { sidebarItems, bottomNavItems } from "../../../components/layout/navItems";
import { isRestaurantPageAllowed } from "../../restaurant/restaurantRoles";
import { CloseShiftPage } from "../../pos/components/CloseShiftPage";
import { ShiftCloseCompletion } from "../components/ShiftCloseCompletion";
import { ShiftSummaryDetails } from "../components/ShiftSummaryDetails";
import {
  getPosPageFromPath,
  getShiftSlipFromPath,
  RESTAURANT_PAGES,
} from "../../../lib/stores/navigationStore";
import { VunaApiError } from "../../../services/vunaApi";
import type { ShiftCloseSlipDTO } from "../types";

const mocked = vi.hoisted(() => ({
  previewData: null as unknown,
  closeCall: vi.fn(),
  statusCall: vi.fn(),
  renderSlipCall: vi.fn(),
  cachePosSession: vi.fn(),
  printHtml: vi.fn(),
  session: {
    pos_profile: "Bistro Till",
    cashier: "cashier@example.com",
    ready: false,
    status: "OPENING_REQUIRED" as "OPEN" | "OPENING_REQUIRED" | "CLOSING" | "CLOSING_FAILED",
  },
  isReachable: true,
}));

vi.mock("frappe-react-sdk", () => ({
  useFrappeGetCall: (method: string) => {
    if (method.includes("get_preview")) {
      return { data: mocked.previewData, isLoading: false, error: null, mutate: vi.fn() };
    }
    return { data: null, isLoading: false, error: null, mutate: vi.fn() };
  },
  useFrappePostCall: (method: string) => {
    if (method.includes("close_session")) {
      return { call: mocked.closeCall, loading: false };
    }
    if (method.includes("get_pos_session_status")) {
      return { call: mocked.statusCall, loading: false };
    }
    if (method.includes("render_shift_close_slip")) {
      return { call: mocked.renderSlipCall, loading: false };
    }
    return { call: vi.fn(), loading: false };
  },
}));

vi.mock("../../pos/hooks/useBootstrapData", () => ({
  useBootstrapData: () => ({
    data: {
      pos_profile: "Bistro Till",
      pos_mode: "Restaurant",
      current_user: "cashier@example.com",
      currency: "KES",
      currency_precision: 2,
    },
  }),
}));

vi.mock("../../pos/hooks/usePosSessionStatus", () => ({
  usePosSessionStatus: () => ({
    session: mocked.session,
    isLoading: false,
    error: null,
    reload: vi.fn(),
  }),
}));

vi.mock("../../pos/hooks/useConnectivity", () => ({
  useConnectivity: () => ({ isReachable: mocked.isReachable }),
}));

vi.mock("../../../lib/cacheEngine", () => ({
  cachePosSession: (...args: unknown[]) => mocked.cachePosSession(...args),
  hydrate: vi.fn(),
}));

vi.mock("../../../lib/printHtml", () => ({
  printHtml: (...args: unknown[]) => mocked.printHtml(...args),
}));

vi.mock("../../pos/components/PosOpeningEntryDialog", () => ({
  PosOpeningEntryDialog: ({ posProfile }: { posProfile: string }) => (
    <div>Opening Gate Dialog: {posProfile}</div>
  ),
}));

const PREVIEW_SLIP: ShiftCloseSlipDTO = {
  pos_closing_entry: null,
  pos_opening_entry: "POS-OPE-001",
  company: "Vuna Foods",
  restaurant: "Bistro HQ",
  branch: "Westlands",
  pos_profile: "Bistro Till",
  currency: "KES",
  user: "cashier@example.com",
  display_name: "Alice Cashier",
  roles: ["Cashier"],
  sales_person: null,
  shift_start: "2026-12-03T08:00:00",
  shift_end: "2026-12-03T16:00:00",
  sessions_handled: 5,
  guest_covers: 12,
  net_sales: 8500,
  avg_spend_per_cover: 708.33,
  walkouts_count: 0,
  cancellations_count: 1,
  payment_reconciliation: [
    { mode_of_payment: "Cash", expected: 8500, counted: null, diff: null },
  ],
  total_variance: null,
  summary_state: "preview",
  generated_at: "2026-12-03T16:00:01",
  activity_state: "live",
};

const FINALIZED_SLIP: ShiftCloseSlipDTO = {
  ...PREVIEW_SLIP,
  pos_closing_entry: "POS-CLO-001",
  payment_reconciliation: [
    { mode_of_payment: "Cash", expected: 8500, counted: 8500, diff: 0 },
  ],
  total_variance: 0,
  summary_state: "finalized",
};

describe("Navigation, read-only gate, and restaurant shift closing workflows", () => {
  let container: HTMLDivElement;
  let root: Root;

  beforeEach(() => {
    (globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true;
    container = document.createElement("div");
    document.body.appendChild(container);
    root = createRoot(container);
    mocked.isReachable = true;
    mocked.closeCall.mockReset();
    mocked.statusCall.mockReset();
    mocked.renderSlipCall.mockReset();
    mocked.cachePosSession.mockReset();
    mocked.printHtml.mockReset();
    mocked.previewData = {
      message: {
        ok: true,
        data: {
          opening_entry: "POS-OPE-001",
          pos_profile: "Bistro Till",
          cashier: "cashier@example.com",
          period_start_date: "2026-12-03 08:00:00",
          period_end_date: "2026-12-03 16:00:00",
          invoice_count: 5,
          invoices: [],
          net_total: 8500,
          total_taxes_and_charges: 0,
          grand_total: 8500,
          total_quantity: 12,
          payments: [
            {
              mode_of_payment: "Cash",
              opening_amount: 0,
              expected_amount: 8500,
              closing_amount: 8500,
              difference: 0,
            },
          ],
          shift_summary: PREVIEW_SLIP,
        },
      },
    };
  });

  afterEach(async () => {
    await act(async () => {
      root.unmount();
    });
    container.remove();
    vi.restoreAllMocks();
  });

  it("gates Reports nav & routes strictly on server capabilities while preserving Retail and kitchen-only", () => {
    expect(RESTAURANT_PAGES).toContain("Reports");
    expect(RESTAURANT_PAGES).toContain("Shift History");
    expect(RESTAURANT_PAGES).toContain("Shift Slip");
    expect(getPosPageFromPath("/vunapos/reports")).toBe("Reports");
    expect(getPosPageFromPath("/vunapos/shift-history")).toBe("Shift History");
    expect(getPosPageFromPath("/vunapos/shift-slips/POS-CLO-001")).toBe("Shift Slip");
    expect(getShiftSlipFromPath("/vunapos/shift-slips/POS-CLO-001")).toBe("POS-CLO-001");

    // Retail never gets Reports nav item
    expect(
      sidebarItems({ canViewReports: true }, "Retail").some((i) => i.label === "Reports"),
    ).toBe(false);

    // Restaurant shows Reports only when server capability canViewReports is true
    expect(
      sidebarItems({ canViewReports: false }, "Restaurant").some((i) => i.label === "Reports"),
    ).toBe(false);
    expect(
      sidebarItems({ canViewReports: true }, "Restaurant").some((i) => i.label === "Reports"),
    ).toBe(true);
    expect(
      bottomNavItems({ canViewReports: true }, "Restaurant").some((i) => i.label === "Reports"),
    ).toBe(true);

    // Kitchen-only remains unchanged even if canViewReports were passed
    expect(
      sidebarItems({ kitchenOnly: true, canViewReports: true }, "Restaurant").map((i) => i.label),
    ).toEqual(["Kitchen"]);
    expect(
      isRestaurantPageAllowed("Reports", false, { kitchenOnly: true, canViewReports: true }),
    ).toBe(false);
    expect(
      isRestaurantPageAllowed("Reports", false, { canViewReports: true }),
    ).toBe(true);
    expect(
      isRestaurantPageAllowed("Shift History", false, { canViewShiftHistory: true }),
    ).toBe(true);
  });

  it("renders isolated read-only view without mounting selling children when no shift is open", async () => {
    for (const status of ["OPENING_REQUIRED", "CLOSING", "CLOSING_FAILED"] as const) {
      mocked.session = {
        pos_profile: "Bistro Till",
        cashier: "cashier@example.com",
        ready: false,
        status,
      };

      // Authorized read-only page renders without mounting children
      await act(async () => {
        root.render(
          <PosOpeningGate renderReadOnlyView={() => <div>Isolated Read-Only View</div>}>
            <div>Operational Selling Workspace</div>
          </PosOpeningGate>,
        );
      });
      expect(container.textContent).toContain("Isolated Read-Only View");
      expect(container.textContent).not.toContain("Operational Selling Workspace");

      // Operational route returns null from renderReadOnlyView -> blocked by gate!
      await act(async () => {
        root.render(
          <PosOpeningGate renderReadOnlyView={() => null}>
            <div>Operational Selling Workspace</div>
          </PosOpeningGate>,
        );
      });
      expect(container.textContent).not.toContain("Operational Selling Workspace");
    }
  });

  it("shows provisional preview, prevents duplicate closes, isolates post-commit cache failure, and handles uncertain transport errors", async () => {
    const onClosed = vi.fn();
    mocked.cachePosSession.mockRejectedValueOnce(new Error("IndexedDB quota exceeded"));
    mocked.closeCall.mockResolvedValueOnce({
      message: {
        ok: true,
        data: {
          name: "POS-CLO-001",
          status: "Submitted",
          pos_profile: "Bistro Till",
          cashier: "cashier@example.com",
          session: { ready: false, status: "OPENING_REQUIRED", pos_profile: "Bistro Till", cashier: "cashier@example.com", has_opening_entry: false, opening_entry: null },
          shift_summary: FINALIZED_SLIP,
        },
      },
    });

    await act(async () => {
      root.render(
        <CloseShiftPage
          posProfile="Bistro Till"
          currency="KES"
          posMode="Restaurant"
          user="cashier@example.com"
          onBack={vi.fn()}
          onRestaurantShiftClosed={onClosed}
        />,
      );
    });

    // Provisional restaurant preview visible
    expect(container.textContent).toContain("Provisional Restaurant Shift Preview");
    expect(container.textContent).not.toContain("Print Shift Slip");

    // Open confirm dialog and trigger close
    const closeBtn = Array.from(container.querySelectorAll("button")).find((b) =>
      b.textContent?.includes("Close POS Shift"),
    )!;
    await act(async () => {
      closeBtn.click();
    });
    const confirmBtns = Array.from(container.querySelectorAll("button")).filter((b) =>
      b.textContent?.includes("Close POS Shift"),
    );
    const dialogConfirm = confirmBtns[confirmBtns.length - 1];

    // Rapid double click only fires ONE server request!
    await act(async () => {
      dialogConfirm.click();
      dialogConfirm.click();
    });

    expect(mocked.closeCall).toHaveBeenCalledTimes(1);
    expect(onClosed).toHaveBeenCalledTimes(1);
    expect(onClosed.mock.calls[0][0]).toMatchObject({
      closingEntry: "POS-CLO-001",
      status: "Submitted",
      cacheWarning: "IndexedDB quota exceeded",
    });

    // Now verify uncertain transport error does NOT invite blind resubmission
    const onClosed2 = vi.fn();
    mocked.closeCall.mockRejectedValueOnce(new Error("Network timeout"));
    await act(async () => {
      root.render(
        <CloseShiftPage
          key="uncertain"
          posProfile="Bistro Till"
          currency="KES"
          posMode="Restaurant"
          user="cashier@example.com"
          onBack={vi.fn()}
          onRestaurantShiftClosed={onClosed2}
        />,
      );
    });
    const closeBtn2 = Array.from(container.querySelectorAll("button")).find((b) =>
      b.textContent?.includes("Close POS Shift"),
    )!;
    await act(async () => {
      closeBtn2.click();
    });
    const confirmBtns2 = Array.from(container.querySelectorAll("button")).filter((b) =>
      b.textContent?.includes("Close POS Shift"),
    );
    await act(async () => {
      confirmBtns2[confirmBtns2.length - 1].click();
    });
    expect(container.textContent).toContain("Verify Shift Status");
    expect(closeBtn2.disabled).toBe(true);
    expect(onClosed2).not.toHaveBeenCalled();

    // Server rejection (e.g. validation error) keeps exact error message
    const rejected = new VunaApiError("Resolve queued sales first", "ValidationError");
    rejected.serverRejected = true;
    mocked.closeCall.mockRejectedValueOnce(rejected);
    await act(async () => {
      root.render(
        <CloseShiftPage
          key="rejected"
          posProfile="Bistro Till"
          currency="KES"
          posMode="Restaurant"
          user="cashier@example.com"
          onBack={vi.fn()}
          onRestaurantShiftClosed={vi.fn()}
        />,
      );
    });
    const closeBtn3 = Array.from(container.querySelectorAll("button")).find((b) =>
      b.textContent?.includes("Close POS Shift"),
    )!;
    await act(async () => {
      closeBtn3.click();
    });
    const confirmBtns3 = Array.from(container.querySelectorAll("button")).filter((b) =>
      b.textContent?.includes("Close POS Shift"),
    );
    await act(async () => {
      confirmBtns3[confirmBtns3.length - 1].click();
    });
    expect(container.textContent).toContain("Resolve queued sales first");
    expect(container.textContent).not.toContain("Verify Shift Status");
  });

  it("blocks printing for Queued/Failed closings and prints submitted slips manually with retry", async () => {
    await act(async () => {
      root.render(
        <ShiftCloseCompletion
          record={{
            user: "cashier@example.com",
            posProfile: "Bistro Till",
            closingEntry: "POS-CLO-Q1",
            status: "Queued",
            shiftSummary: null,
          }}
          canPrintShiftSlip={true}
          canViewReports={true}
          canViewShiftHistory={true}
          onOpenHistory={vi.fn()}
          onOpenReports={vi.fn()}
          onStartNewShift={vi.fn()}
        />,
      );
    });
    expect(container.textContent).toContain("only be printed after the closing entry reaches Submitted");
    expect(container.textContent).not.toContain("Print Shift Slip");

    // Submitted slip manual print & retry
    mocked.renderSlipCall
      .mockRejectedValueOnce(new Error("Temporary printer endpoint error"))
      .mockResolvedValueOnce({
        message: {
          ok: true,
          data: {
            pos_closing_entry: "POS-CLO-001",
            print_format: "Shift Summary Slip",
            html: "<div class='shift-slip'>POS-CLO-001</div>",
          },
        },
      });

    await act(async () => {
      root.render(
        <ShiftSummaryDetails summary={FINALIZED_SLIP} canPrint={true} />,
      );
    });
    const printBtn = Array.from(container.querySelectorAll("button")).find((b) =>
      b.textContent?.includes("Print Shift Slip"),
    )!;
    await act(async () => {
      printBtn.click();
    });
    expect(container.textContent).toContain("Temporary printer endpoint error");
    expect(mocked.printHtml).not.toHaveBeenCalled();

    const retryBtn = Array.from(container.querySelectorAll("button")).find((b) =>
      b.textContent?.includes("Retry print"),
    )!;
    await act(async () => {
      retryBtn.click();
    });
    expect(mocked.printHtml).toHaveBeenCalledWith(
      "<div class='shift-slip'>POS-CLO-001</div>",
    );
    expect(container.textContent).toContain("Verify physical paper output");
  });
});
