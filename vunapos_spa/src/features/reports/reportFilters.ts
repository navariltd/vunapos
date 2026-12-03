import type {
  CommonReportFilters,
  KitchenReportFilters,
  ReportDatePreset,
  ReportKey,
  ShiftEmployeeRole,
  ShiftReportFilters,
} from "./types";

export const MAX_REPORT_WINDOW_DAYS = 31;
export const DEFAULT_SLA_TARGET_MINS = 15;

export type ReportDraftFilters = {
  company: string;
  restaurant: string;
  branch: string;
  preset: ReportDatePreset;
  from_datetime: string;
  to_datetime: string;
  // Kitchen-specific
  kitchen_station: string;
  service_type: string;
  sla_target_mins: string;
  // Shift-specific
  pos_profile: string;
  employee_role: ShiftEmployeeRole;
  user: string;
  pos_opening_entry: string;
  include_pin_attribution: boolean;
};

type CalendarDate = { year: number; month: number; day: number };

function pad2(n: number): string {
  return String(n).padStart(2, "0");
}

function formatDateStart(d: CalendarDate): string {
  return `${d.year}-${pad2(d.month)}-${pad2(d.day)}T00:00:00`;
}

function addDays(date: CalendarDate, deltaDays: number): CalendarDate {
  const utc = new Date(Date.UTC(date.year, date.month - 1, date.day + deltaDays));
  return {
    year: utc.getUTCFullYear(),
    month: utc.getUTCMonth() + 1,
    day: utc.getUTCDate(),
  };
}

/**
 * Resolve today's calendar date in the Frappe site timezone (never browser timezone).
 * Prefers server_now ISO timestamp (already in site timezone) when available,
 * falling back to Intl.DateTimeFormat in the authoritative siteTimezone.
 */
export function getSiteToday(siteTimezone?: string | null, serverNowIso?: string | null): CalendarDate {
  if (serverNowIso) {
    const match = serverNowIso.match(/^(\d{4})-(\d{2})-(\d{2})/);
    if (match) {
      return {
        year: Number(match[1]),
        month: Number(match[2]),
        day: Number(match[3]),
      };
    }
  }
  const now = new Date();
  const tz = siteTimezone && siteTimezone.trim() ? siteTimezone.trim() : "UTC";
  try {
    const parts = new Intl.DateTimeFormat("en-CA", {
      timeZone: tz,
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
    }).formatToParts(now);
    const year = Number(parts.find((p) => p.type === "year")?.value);
    const month = Number(parts.find((p) => p.type === "month")?.value);
    const day = Number(parts.find((p) => p.type === "day")?.value);
    if (Number.isFinite(year) && Number.isFinite(month) && Number.isFinite(day)) {
      return { year, month, day };
    }
  } catch {
    // Fallback to UTC if an unrecognized timezone identifier was returned.
  }
  return {
    year: now.getUTCFullYear(),
    month: now.getUTCMonth() + 1,
    day: now.getUTCDate(),
  };
}

/**
 * Build half-open `[from_datetime, to_datetime)` bounds in Frappe site timezone.
 */
export function buildDatePresetRange(
  preset: Exclude<ReportDatePreset, "custom">,
  siteTimezone?: string | null,
  serverNowIso?: string | null,
): { from_datetime: string; to_datetime: string } {
  const today = getSiteToday(siteTimezone, serverNowIso);
  const tomorrow = addDays(today, 1);

  switch (preset) {
    case "today":
      return {
        from_datetime: formatDateStart(today),
        to_datetime: formatDateStart(tomorrow),
      };
    case "yesterday": {
      const yesterday = addDays(today, -1);
      return {
        from_datetime: formatDateStart(yesterday),
        to_datetime: formatDateStart(today),
      };
    }
    case "last_7_days": {
      const start = addDays(today, -6);
      return {
        from_datetime: formatDateStart(start),
        to_datetime: formatDateStart(tomorrow),
      };
    }
    case "last_30_days": {
      const start = addDays(today, -29);
      return {
        from_datetime: formatDateStart(start),
        to_datetime: formatDateStart(tomorrow),
      };
    }
  }
}

export function createInitialDraftFilters(params: {
  company?: string | null;
  restaurant?: string | null;
  branch?: string | null;
  siteTimezone?: string | null;
  serverNow?: string | null;
}): ReportDraftFilters {
  const range = buildDatePresetRange("today", params.siteTimezone, params.serverNow);
  return {
    company: params.company || "",
    restaurant: params.restaurant || "",
    branch: params.branch || "",
    preset: "today",
    from_datetime: range.from_datetime,
    to_datetime: range.to_datetime,
    kitchen_station: "",
    service_type: "",
    sla_target_mins: String(DEFAULT_SLA_TARGET_MINS),
    pos_profile: "",
    employee_role: "All",
    user: "",
    pos_opening_entry: "",
    include_pin_attribution: false,
  };
}

/**
 * Scope changes clear dependent selections so mismatched parent/child filters can never be sent.
 */
export function applyScopeChange(
  current: ReportDraftFilters,
  field: "company" | "restaurant" | "branch" | "pos_profile" | "user",
  value: string,
): ReportDraftFilters {
  if (field === "company") {
    return {
      ...current,
      company: value,
      restaurant: "",
      branch: "",
      kitchen_station: "",
      pos_profile: "",
      pos_opening_entry: "",
    };
  }
  if (field === "restaurant" || field === "branch") {
    return {
      ...current,
      [field]: value,
      kitchen_station: "",
      pos_profile: "",
      pos_opening_entry: "",
    };
  }
  if (field === "pos_profile" || field === "user") {
    return {
      ...current,
      [field]: value,
      pos_opening_entry: "",
    };
  }
  return current;
}

export function toDatetimeLocalInput(iso: string): string {
  if (!iso) return "";
  const match = iso.match(/^(\d{4}-\d{2}-\d{2})[T ](\d{2}:\d{2})/);
  return match ? `${match[1]}T${match[2]}` : iso;
}

export function fromDatetimeLocalInput(value: string): string {
  if (!value) return "";
  if (/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(value)) {
    return `${value}:00`;
  }
  return value;
}

function parseNaiveUtcMs(iso: string): number | null {
  const match = iso.match(/^(\d{4})-(\d{2})-(\d{2})[T ](\d{2}):(\d{2})(?::(\d{2}))?/);
  if (!match) return null;
  const [, y, m, d, hh, mm, ss] = match;
  return Date.UTC(
    Number(y),
    Number(m) - 1,
    Number(d),
    Number(hh),
    Number(mm),
    Number(ss || "0"),
  );
}

export function validateDraftFilters(
  reportKey: ReportKey,
  draft: ReportDraftFilters,
): string | null {
  if (!draft.company.trim()) return "Select a Company before running the report.";
  if (!draft.restaurant.trim()) return "Select a Restaurant before running the report.";
  if (!draft.branch.trim()) return "Select a Branch before running the report.";
  if (!draft.from_datetime.trim() || !draft.to_datetime.trim()) {
    return "Select both From and To (exclusive) datetimes.";
  }

  const fromMs = parseNaiveUtcMs(draft.from_datetime);
  const toMs = parseNaiveUtcMs(draft.to_datetime);
  if (fromMs === null || toMs === null) {
    return "Dates must be valid ISO datetimes.";
  }
  if (fromMs >= toMs) {
    return "From datetime must precede To (exclusive) datetime.";
  }
  const days = (toMs - fromMs) / 86_400_000;
  if (days > MAX_REPORT_WINDOW_DAYS) {
    return `Report window exceeds the live limit of ${MAX_REPORT_WINDOW_DAYS} days. Narrow the date range.`;
  }

  if (reportKey === "order_kitchen_performance") {
    const raw = draft.sla_target_mins.trim();
    const parsed = raw ? Number(raw) : DEFAULT_SLA_TARGET_MINS;
    if (!Number.isFinite(parsed) || parsed <= 0) {
      return "SLA target minutes must be a positive number.";
    }
  }

  if (
    reportKey === "restaurant_shift_summary" &&
    draft.employee_role === "Chef" &&
    draft.pos_opening_entry.trim()
  ) {
    return "Chef reports use datetime windows, not POS Opening Entries. Clear POS Opening Entry or switch Employee Role.";
  }

  return null;
}

/**
 * Build the exact payload submitted for a report tab.
 * Omits unset optional filters and excludes filters belonging to other tabs.
 */
export function buildReportPayload(
  reportKey: ReportKey,
  draft: ReportDraftFilters,
): KitchenReportFilters | ShiftReportFilters {
  const common: CommonReportFilters = {
    company: draft.company.trim(),
    restaurant: draft.restaurant.trim(),
    branch: draft.branch.trim(),
    from_datetime: draft.from_datetime.trim(),
    to_datetime: draft.to_datetime.trim(),
  };

  if (reportKey === "restaurant_shift_summary") {
    const payload: ShiftReportFilters = { ...common };
    if (draft.pos_profile.trim()) payload.pos_profile = draft.pos_profile.trim();
    if (draft.employee_role && draft.employee_role !== "All") {
      payload.employee_role = draft.employee_role;
    } else {
      payload.employee_role = "All";
    }
    if (draft.user.trim()) payload.user = draft.user.trim();
    if (draft.pos_opening_entry.trim()) {
      payload.pos_opening_entry = draft.pos_opening_entry.trim();
    }
    if (draft.include_pin_attribution) {
      payload.include_pin_attribution = true;
    }
    return payload;
  }

  const payload: KitchenReportFilters = { ...common };
  if (draft.kitchen_station.trim()) {
    payload.kitchen_station = draft.kitchen_station.trim();
  }
  if (draft.service_type.trim()) {
    payload.service_type = draft.service_type.trim();
  }
  if (reportKey === "order_kitchen_performance") {
    const raw = draft.sla_target_mins.trim();
    const target = raw ? Number(raw) : DEFAULT_SLA_TARGET_MINS;
    payload.sla_target_mins = Number.isFinite(target) && target > 0 ? target : DEFAULT_SLA_TARGET_MINS;
  }
  return payload;
}

export function serializeReportPayload(payload: Record<string, unknown> | null): string {
  if (!payload) return "";
  const sorted: Record<string, unknown> = {};
  for (const key of Object.keys(payload).sort()) {
    sorted[key] = payload[key];
  }
  return JSON.stringify(sorted);
}
