import { AlertTriangle, Play, RefreshCw } from "lucide-react";

import { Button } from "../../../components/ui/Button";
import { cn } from "../../../lib/cn";
import { useReportFilterOptions } from "../hooks/useReportFilterOptions";
import {
  applyScopeChange,
  buildDatePresetRange,
  fromDatetimeLocalInput,
  toDatetimeLocalInput,
  type ReportDraftFilters,
} from "../reportFilters";
import type {
  ReportDatePreset,
  ReportFilterOptionField,
  ReportKey,
  ShiftEmployeeRole,
} from "../types";

type ReportFilterBarProps = {
  reportKey: ReportKey;
  draft: ReportDraftFilters;
  onChange: (next: ReportDraftFilters, scopeChanged?: boolean) => void;
  onRun: () => void;
  onRefresh: () => void;
  loading: boolean;
  hasRun: boolean;
  isStale: boolean;
  isReachable: boolean;
  siteTimezone: string;
  serverNow?: string;
};

const DATE_PRESETS: Array<{ key: ReportDatePreset; label: string }> = [
  { key: "today", label: "Today" },
  { key: "yesterday", label: "Yesterday" },
  { key: "last_7_days", label: "Last 7 days" },
  { key: "last_30_days", label: "Last 30 days" },
  { key: "custom", label: "Custom" },
];

export function ReportFilterBar({
  reportKey,
  draft,
  onChange,
  onRun,
  onRefresh,
  loading,
  hasRun,
  isStale,
  isReachable,
  siteTimezone,
  serverNow,
}: ReportFilterBarProps) {
  const hasCompany = Boolean(draft.company.trim());
  const hasLocation = Boolean(
    draft.company.trim() && draft.restaurant.trim() && draft.branch.trim(),
  );

  const companyOptions = useReportFilterOptions({
    reportKey,
    field: "company",
    enabled: isReachable,
  });
  const restaurantOptions = useReportFilterOptions({
    reportKey,
    field: "restaurant",
    scope: hasCompany ? { company: draft.company } : undefined,
    enabled: isReachable && hasCompany,
  });
  const branchOptions = useReportFilterOptions({
    reportKey,
    field: "branch",
    scope: hasCompany ? { company: draft.company } : undefined,
    enabled: isReachable && hasCompany,
  });

  const isKitchenReport =
    reportKey === "order_kitchen_performance" ||
    reportKey === "kitchen_exceptions_waste";
  const isShiftReport = reportKey === "restaurant_shift_summary";

  const stationOptions = useReportFilterOptions({
    reportKey,
    field: "kitchen_station",
    scope: hasLocation
      ? {
          company: draft.company,
          restaurant: draft.restaurant,
          branch: draft.branch,
        }
      : undefined,
    enabled: isReachable && isKitchenReport && hasLocation,
  });
  const serviceTypeOptions = useReportFilterOptions({
    reportKey,
    field: "service_type",
    enabled: isReachable && isKitchenReport,
  });
  const profileOptions = useReportFilterOptions({
    reportKey,
    field: "pos_profile",
    scope: hasLocation
      ? {
          company: draft.company,
          restaurant: draft.restaurant,
          branch: draft.branch,
        }
      : undefined,
    enabled: isReachable && isShiftReport && hasLocation,
  });
  const userOptions = useReportFilterOptions({
    reportKey,
    field: "user",
    scope: hasLocation
      ? {
          company: draft.company,
          restaurant: draft.restaurant,
          branch: draft.branch,
        }
      : undefined,
    enabled: isReachable && isShiftReport && hasLocation,
  });
  const openingOptions = useReportFilterOptions({
    reportKey,
    field: "pos_opening_entry",
    scope: hasLocation
      ? {
          company: draft.company,
          restaurant: draft.restaurant,
          branch: draft.branch,
          pos_profile: draft.pos_profile || undefined,
          user: draft.user || undefined,
        }
      : undefined,
    enabled: isReachable && isShiftReport && hasLocation,
  });

  function selectPreset(preset: ReportDatePreset) {
    if (preset === "custom") {
      onChange({ ...draft, preset: "custom" }, false);
      return;
    }
    const range = buildDatePresetRange(preset, siteTimezone, serverNow);
    onChange(
      {
        ...draft,
        preset,
        from_datetime: range.from_datetime,
        to_datetime: range.to_datetime,
      },
      false,
    );
  }

  return (
    <div className="space-y-4 rounded-lg border border-outline-variant bg-surface-container-low p-4">
      <div className="grid gap-3 sm:grid-cols-3">
        <OptionSelect
          id="report-company"
          label="Company"
          required
          value={draft.company}
          options={companyOptions}
          onChange={(val) => onChange(applyScopeChange(draft, "company", val), true)}
        />
        <OptionSelect
          id="report-restaurant"
          label="Restaurant"
          required
          disabled={!hasCompany}
          value={draft.restaurant}
          options={restaurantOptions}
          onChange={(val) => onChange(applyScopeChange(draft, "restaurant", val), true)}
        />
        <OptionSelect
          id="report-branch"
          label="Branch"
          required
          disabled={!hasCompany}
          value={draft.branch}
          options={branchOptions}
          onChange={(val) => onChange(applyScopeChange(draft, "branch", val), true)}
        />
      </div>

      <div className="space-y-2 border-t border-outline-variant pt-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex flex-wrap gap-1.5" role="group" aria-label="Date range presets">
            {DATE_PRESETS.map((preset) => (
              <button
                key={preset.key}
                type="button"
                aria-pressed={draft.preset === preset.key}
                onClick={() => selectPreset(preset.key)}
                className={cn(
                  "rounded-md border px-2.5 py-1 text-xs font-medium transition-colors",
                  draft.preset === preset.key
                    ? "border-primary bg-primary text-on-primary"
                    : "border-outline-variant bg-surface text-on-surface hover:bg-surface-container-high",
                )}
              >
                {preset.label}
              </button>
            ))}
          </div>
          <span className="text-[11px] text-on-surface-variant">
            Site timezone: <strong>{siteTimezone || "UTC"}</strong> · Half-open [From, To) · Max 31 days
          </span>
        </div>

        <div className="grid gap-3 sm:grid-cols-2">
          <label className="block text-xs">
            <span className="font-medium text-on-surface-variant">From</span>
            <input
              type="datetime-local"
              value={toDatetimeLocalInput(draft.from_datetime)}
              onChange={(e) =>
                onChange(
                  {
                    ...draft,
                    preset: "custom",
                    from_datetime: fromDatetimeLocalInput(e.target.value),
                  },
                  false,
                )
              }
              className="mt-1 block w-full rounded-md border border-outline-variant bg-surface px-2.5 py-1.5 text-sm text-on-surface"
            />
          </label>
          <label className="block text-xs">
            <span className="font-medium text-on-surface-variant">To (exclusive)</span>
            <input
              type="datetime-local"
              value={toDatetimeLocalInput(draft.to_datetime)}
              onChange={(e) =>
                onChange(
                  {
                    ...draft,
                    preset: "custom",
                    to_datetime: fromDatetimeLocalInput(e.target.value),
                  },
                  false,
                )
              }
              className="mt-1 block w-full rounded-md border border-outline-variant bg-surface px-2.5 py-1.5 text-sm text-on-surface"
            />
          </label>
        </div>
      </div>

      {isKitchenReport ? (
        <div className="grid gap-3 border-t border-outline-variant pt-3 sm:grid-cols-3">
          <OptionSelect
            id="report-station"
            label="Kitchen Station (optional)"
            disabled={!hasLocation}
            placeholder="All stations"
            value={draft.kitchen_station}
            options={stationOptions}
            onChange={(val) => onChange({ ...draft, kitchen_station: val }, false)}
          />
          <OptionSelect
            id="report-service-type"
            label="Service Type (optional)"
            placeholder="All service types"
            value={draft.service_type}
            options={serviceTypeOptions}
            onChange={(val) => onChange({ ...draft, service_type: val }, false)}
          />
          {reportKey === "order_kitchen_performance" ? (
            <label className="block text-xs">
              <span className="font-medium text-on-surface-variant">SLA Target (mins)</span>
              <input
                type="number"
                min="1"
                step="0.5"
                value={draft.sla_target_mins}
                onChange={(e) =>
                  onChange({ ...draft, sla_target_mins: e.target.value }, false)
                }
                className="mt-1 block w-full rounded-md border border-outline-variant bg-surface px-2.5 py-1.5 text-sm text-on-surface"
              />
            </label>
          ) : null}
        </div>
      ) : null}

      {isShiftReport ? (
        <div className="space-y-3 border-t border-outline-variant pt-3">
          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
            <OptionSelect
              id="report-pos-profile"
              label="POS Profile (optional)"
              disabled={!hasLocation}
              placeholder="All profiles"
              value={draft.pos_profile}
              options={profileOptions}
              onChange={(val) =>
                onChange(applyScopeChange(draft, "pos_profile", val), false)
              }
            />
            <label className="block text-xs">
              <span className="font-medium text-on-surface-variant">Employee Role</span>
              <select
                value={draft.employee_role}
                onChange={(e) =>
                  onChange(
                    { ...draft, employee_role: e.target.value as ShiftEmployeeRole },
                    false,
                  )
                }
                className="mt-1 block w-full rounded-md border border-outline-variant bg-surface px-2.5 py-1.5 text-sm text-on-surface"
              >
                <option value="All">All</option>
                <option value="Waiter">Waiter</option>
                <option value="Cashier">Cashier</option>
                <option value="Chef">Chef</option>
              </select>
            </label>
            <OptionSelect
              id="report-user"
              label="User (optional)"
              disabled={!hasLocation}
              placeholder="All staff"
              value={draft.user}
              options={userOptions}
              onChange={(val) => onChange(applyScopeChange(draft, "user", val), false)}
            />
            <OptionSelect
              id="report-opening-entry"
              label="POS Opening Entry (optional)"
              disabled={!hasLocation || draft.employee_role === "Chef"}
              placeholder="All shifts in window"
              value={draft.pos_opening_entry}
              options={openingOptions}
              onChange={(val) =>
                onChange({ ...draft, pos_opening_entry: val }, false)
              }
            />
          </div>
          <label className="inline-flex items-center gap-2 text-xs text-on-surface">
            <input
              type="checkbox"
              checked={draft.include_pin_attribution}
              onChange={(e) =>
                onChange(
                  { ...draft, include_pin_attribution: e.target.checked },
                  false,
                )
              }
              className="size-4 rounded border-outline-variant"
            />
            <span>Include PIN salesperson attribution (for PIN-enabled profiles)</span>
          </label>
        </div>
      ) : null}

      <div className="flex flex-wrap items-center justify-between gap-3 border-t border-outline-variant pt-3">
        <div className="flex flex-wrap items-center gap-2">
          <Button
            disabled={loading || !isReachable}
            onClick={onRun}
          >
            <Play className="mr-1.5 size-4" />
            {loading ? "Running..." : "Run report"}
          </Button>
          {hasRun ? (
            <Button
              variant="secondary"
              disabled={loading || !isReachable}
              onClick={onRefresh}
            >
              <RefreshCw className="mr-1.5 size-4" />
              Refresh
            </Button>
          ) : null}
        </div>

        {isStale ? (
          <div
            role="status"
            className="inline-flex items-center gap-1.5 rounded-md border border-amber-500/40 bg-amber-500/10 px-2.5 py-1 text-xs text-amber-800 dark:text-amber-200"
          >
            <AlertTriangle className="size-3.5 shrink-0" />
            <span>Filters changed since last run. Click Run report to update.</span>
          </div>
        ) : null}
      </div>
    </div>
  );
}

type OptionSelectProps = {
  id: string;
  label: string;
  value: string;
  required?: boolean;
  disabled?: boolean;
  placeholder?: string;
  options: ReturnType<typeof useReportFilterOptions>;
  onChange: (value: string) => void;
};

function OptionSelect({
  id,
  label,
  value,
  required = false,
  disabled = false,
  placeholder,
  options,
  onChange,
}: OptionSelectProps) {
  const hasCurrentInItems = options.items.some((item) => item.value === value);

  return (
    <div className="space-y-1 text-xs">
      <div className="flex items-center justify-between gap-2">
        <label htmlFor={id} className="font-medium text-on-surface-variant">
          {label}
          {required ? <span className="ml-0.5 text-error">*</span> : null}
        </label>
        {options.hasMore ? (
          <button
            type="button"
            disabled={options.loading || disabled}
            onClick={options.loadMore}
            className="text-[11px] font-medium text-primary hover:underline disabled:opacity-50"
          >
            {options.loading ? "Loading..." : "Load more"}
          </button>
        ) : null}
      </div>
      <select
        id={id}
        disabled={disabled}
        value={value}
        onChange={(e) => onChange(e.target.value)}
        className="block w-full rounded-md border border-outline-variant bg-surface px-2.5 py-1.5 text-sm text-on-surface disabled:opacity-50"
      >
        <option value="">
          {placeholder || (options.loading ? "Loading..." : `Select ${label.toLowerCase()}`)}
        </option>
        {value && !hasCurrentInItems ? (
          <option value={value}>{value}</option>
        ) : null}
        {options.items.map((item) => (
          <option key={item.value} value={item.value}>
            {item.label}
          </option>
        ))}
      </select>
      {options.error ? (
        <p className="text-[11px] text-error">{options.error}</p>
      ) : null}
    </div>
  );
}

export type FilterFieldType = ReportFilterOptionField;
