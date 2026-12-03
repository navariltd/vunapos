import type { ReportKey } from "./types";

export type ReportDefinition = {
  key: ReportKey;
  title: string;
  shortTitle: string;
  nativeName: string;
  description: string;
};

export const REPORT_DEFINITIONS: readonly ReportDefinition[] = [
  {
    key: "order_kitchen_performance",
    title: "Order and Kitchen Performance",
    shortTitle: "Performance",
    nativeName: "Order and Kitchen Performance",
    description:
      "Station and service throughput, nonadditive stage timings, percentiles, SLA compliance and visits.",
  },
  {
    key: "kitchen_exceptions_waste",
    title: "Kitchen Exceptions and Waste",
    shortTitle: "Exceptions & Waste",
    nativeName: "Kitchen Exceptions and Waste",
    description:
      "Exception records by taxonomy, unique-ticket remake and cancellation KPIs, and deduplicated journal waste totals.",
  },
  {
    key: "restaurant_shift_summary",
    title: "Restaurant Shift Summary",
    shortTitle: "Shift Summary",
    nativeName: "Restaurant Shift Summary",
    description:
      "Deduplicated shift activity, role-specific rows, dynamic tender reconciliation, shortages, overages and shift slips.",
  },
] as const;

export const REPORT_DEFINITIONS_BY_KEY: Record<ReportKey, ReportDefinition> = {
  order_kitchen_performance: REPORT_DEFINITIONS[0],
  kitchen_exceptions_waste: REPORT_DEFINITIONS[1],
  restaurant_shift_summary: REPORT_DEFINITIONS[2],
};

// Matches backend kitchen_report_service.EXCEPTION_ACTIONS taxonomy.
const EXCEPTION_TAXONOMY: Record<string, string> = {
  "Record Waste": "Waste",
  "Cancel Order": "Cancellation",
  "Cancel Remake": "Cancelled Remake",
  "Cancel Items": "Cancellation",
  "Stop Preparation": "Stop Preparation",
  "Reject Items": "Rejection",
};

export function exceptionCategory(kind: string): string {
  return EXCEPTION_TAXONOMY[kind] || kind || "Other";
}

export const SLA_GREEN = 85;
export const SLA_ORANGE = 70;

export type MetricTone = "neutral" | "positive" | "warning" | "danger";

export function slaTone(value: number | null | undefined): MetricTone {
  if (value === null || value === undefined || !Number.isFinite(value)) return "neutral";
  if (value >= SLA_GREEN) return "positive";
  if (value >= SLA_ORANGE) return "warning";
  return "danger";
}

export function varianceTone(
  netVariance: number | null | undefined,
  shortages?: number | null,
  overages?: number | null,
): MetricTone {
  if (netVariance === null || netVariance === undefined || !Number.isFinite(netVariance)) {
    return "neutral";
  }
  const hasOffsettingDiscrepancy =
    (typeof shortages === "number" && shortages > 0) ||
    (typeof overages === "number" && overages > 0);
  if (netVariance < 0 || (netVariance === 0 && hasOffsettingDiscrepancy)) return "danger";
  if (netVariance > 0) return "warning";
  return "positive";
}

export function formatReportMoney(
  value: number | null | undefined,
  currency?: string | null,
  precision = 2,
): string {
  if (value === null || value === undefined || !Number.isFinite(value)) return "N/A";
  const digits = Math.max(0, Math.min(6, Math.trunc(precision)));
  const formatted = value.toLocaleString(undefined, {
    minimumFractionDigits: digits,
    maximumFractionDigits: digits,
  });
  return currency ? `${currency} ${formatted}` : formatted;
}

export function formatNumber(value: number | null | undefined, digits = 0): string {
  if (value === null || value === undefined || !Number.isFinite(value)) return "N/A";
  return value.toLocaleString(undefined, {
    minimumFractionDigits: digits,
    maximumFractionDigits: digits,
  });
}

export function formatMinutes(value: number | null | undefined): string {
  if (value === null || value === undefined || !Number.isFinite(value)) return "N/A";
  return `${value.toFixed(1)} min`;
}

export function formatPercent(value: number | null | undefined): string {
  if (value === null || value === undefined || !Number.isFinite(value)) return "N/A";
  return `${value.toFixed(1)}%`;
}

export function formatTimestamp(value: string | null | undefined): string {
  if (!value) return "N/A";
  return value.replace("T", " ").slice(0, 19);
}
