import { describe, expect, it } from "vitest";

import {
  applyScopeChange,
  buildDatePresetRange,
  buildReportPayload,
  createInitialDraftFilters,
  validateDraftFilters,
} from "../reportFilters";
import {
  exceptionCategory,
  formatReportMoney,
  slaTone,
  varianceTone,
} from "../reportDefinitions";

describe("reportFilters", () => {
  it("computes site-timezone half-open date presets from server_now/siteTimezone", () => {
    const today = buildDatePresetRange("today", "Africa/Nairobi", "2026-12-03T23:45:00");
    expect(today).toEqual({
      from_datetime: "2026-12-03T00:00:00",
      to_datetime: "2026-12-04T00:00:00",
    });

    const yesterday = buildDatePresetRange("yesterday", "Africa/Nairobi", "2026-12-03T00:15:00");
    expect(yesterday).toEqual({
      from_datetime: "2026-12-02T00:00:00",
      to_datetime: "2026-12-03T00:00:00",
    });

    const last7 = buildDatePresetRange("last_7_days", "Africa/Nairobi", "2026-12-03T10:00:00");
    expect(last7).toEqual({
      from_datetime: "2026-11-27T00:00:00",
      to_datetime: "2026-12-04T00:00:00",
    });

    const last30 = buildDatePresetRange("last_30_days", "Africa/Nairobi", "2026-12-03T10:00:00");
    expect(last30).toEqual({
      from_datetime: "2026-11-04T00:00:00",
      to_datetime: "2026-12-04T00:00:00",
    });
  });

  it("enforces required scope, half-open order, 31-day cap, SLA, and chef opening rules", () => {
    const base = createInitialDraftFilters({
      company: "Comp A",
      restaurant: "Rest A",
      branch: "Branch A",
      siteTimezone: "Africa/Nairobi",
      serverNow: "2026-12-03T10:00:00",
    });
    expect(validateDraftFilters("order_kitchen_performance", base)).toBeNull();

    // Missing branch
    expect(
      validateDraftFilters("order_kitchen_performance", { ...base, branch: "" }),
    ).toContain("Branch");

    // Equal start/end
    expect(
      validateDraftFilters("order_kitchen_performance", {
        ...base,
        from_datetime: "2026-12-03T00:00:00",
        to_datetime: "2026-12-03T00:00:00",
      }),
    ).toContain("precede");

    // Exceeds 31 days
    expect(
      validateDraftFilters("order_kitchen_performance", {
        ...base,
        from_datetime: "2026-11-01T00:00:00",
        to_datetime: "2026-12-03T00:00:00",
      }),
    ).toContain("31 days");

    // Non-positive SLA
    expect(
      validateDraftFilters("order_kitchen_performance", {
        ...base,
        sla_target_mins: "0",
      }),
    ).toContain("SLA");

    // Chef + opening entry rejected
    expect(
      validateDraftFilters("restaurant_shift_summary", {
        ...base,
        employee_role: "Chef",
        pos_opening_entry: "POS-OPE-001",
      }),
    ).toContain("Chef");
  });

  it("clears dependent selections on scope changes", () => {
    const populated = {
      ...createInitialDraftFilters({
        company: "Comp A",
        restaurant: "Rest A",
        branch: "Branch A",
        siteTimezone: "UTC",
        serverNow: "2026-12-03T10:00:00",
      }),
      kitchen_station: "KS-1",
      pos_profile: "Prof-A",
      pos_opening_entry: "OPEN-1",
      user: "staff@example.com",
    };

    const afterCompany = applyScopeChange(populated, "company", "Comp B");
    expect(afterCompany.company).toBe("Comp B");
    expect(afterCompany.restaurant).toBe("");
    expect(afterCompany.branch).toBe("");
    expect(afterCompany.kitchen_station).toBe("");
    expect(afterCompany.pos_profile).toBe("");
    expect(afterCompany.pos_opening_entry).toBe("");

    const afterBranch = applyScopeChange(populated, "branch", "Branch B");
    expect(afterBranch.company).toBe("Comp A");
    expect(afterBranch.restaurant).toBe("Rest A");
    expect(afterBranch.branch).toBe("Branch B");
    expect(afterBranch.kitchen_station).toBe("");
    expect(afterBranch.pos_profile).toBe("");
    expect(afterBranch.pos_opening_entry).toBe("");
  });

  it("builds report-specific payloads omitting unset optional fields and unrelated tab filters", () => {
    const draft = {
      ...createInitialDraftFilters({
        company: "Comp A",
        restaurant: "Rest A",
        branch: "Branch A",
        siteTimezone: "UTC",
        serverNow: "2026-12-03T10:00:00",
      }),
      kitchen_station: "KS-1",
      sla_target_mins: "12",
      pos_profile: "Prof-A",
      employee_role: "Cashier" as const,
      include_pin_attribution: true,
    };

    const perf = buildReportPayload("order_kitchen_performance", draft);
    expect(perf).toEqual({
      company: "Comp A",
      restaurant: "Rest A",
      branch: "Branch A",
      from_datetime: "2026-12-03T00:00:00",
      to_datetime: "2026-12-04T00:00:00",
      kitchen_station: "KS-1",
      sla_target_mins: 12,
    });
    expect("pos_profile" in perf).toBe(false);
    expect("service_type" in perf).toBe(false);

    const exceptions = buildReportPayload("kitchen_exceptions_waste", draft);
    expect("sla_target_mins" in exceptions).toBe(false);
    expect("pos_profile" in exceptions).toBe(false);

    const shifts = buildReportPayload("restaurant_shift_summary", draft);
    expect(shifts).toEqual({
      company: "Comp A",
      restaurant: "Rest A",
      branch: "Branch A",
      from_datetime: "2026-12-03T00:00:00",
      to_datetime: "2026-12-04T00:00:00",
      pos_profile: "Prof-A",
      employee_role: "Cashier",
      include_pin_attribution: true,
    });
    expect("kitchen_station" in shifts).toBe(false);
  });

  it("preserves N/A, server taxonomy, SLA thresholds, and offsetting-zero variance warning", () => {
    expect(formatReportMoney(null, "KES", 2)).toBe("N/A");
    expect(formatReportMoney(0, "KES", 2)).toContain("0.00");
    expect(exceptionCategory("Reject Items")).toBe("Rejection");
    expect(exceptionCategory("Cancel Remake")).toBe("Cancelled Remake");
    expect(slaTone(null)).toBe("neutral");
    expect(slaTone(90)).toBe("positive");
    expect(slaTone(75)).toBe("warning");
    expect(slaTone(60)).toBe("danger");
    // Zero net variance with offsetting shortages and overages is NOT positive/green!
    expect(varianceTone(0, 50, 50)).toBe("danger");
    expect(varianceTone(0, 0, 0)).toBe("positive");
    expect(varianceTone(null, null, null)).toBe("neutral");
  });
});
