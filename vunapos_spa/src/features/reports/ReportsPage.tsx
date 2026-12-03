import { useEffect, useMemo, useRef, useState } from "react";
import { AlertCircle, BarChart3, Clock, WifiOff } from "lucide-react";

import { cn } from "../../lib/cn";
import { useConnectivity } from "../pos/hooks/useConnectivity";
import type { BootstrapData } from "../pos/types";
import { KitchenExceptionsWaste } from "./components/KitchenExceptionsWaste";
import { OrderKitchenPerformance } from "./components/OrderKitchenPerformance";
import { ReportActions } from "./components/ReportActions";
import { ReportFilterBar } from "./components/ReportFilterBar";
import { RestaurantShiftSummary } from "./components/RestaurantShiftSummary";
import { useReportExecution } from "./hooks/useReportExecution";
import {
  formatTimestamp,
  REPORT_DEFINITIONS,
  REPORT_DEFINITIONS_BY_KEY,
} from "./reportDefinitions";
import {
  createInitialDraftFilters,
  type ReportDraftFilters,
} from "./reportFilters";
import type {
  KitchenExceptionsReportDTO,
  OrderKitchenReportDTO,
  ReportKey,
  ReportingCapabilitiesDTO,
  ShiftSummaryReportDTO,
} from "./types";

type ReportsPageProps = {
  bootstrap: BootstrapData;
  capabilities: ReportingCapabilitiesDTO;
  capabilitiesLoading?: boolean;
  capabilitiesError?: string | null;
  onOpenShiftSlip?: (posClosingEntry: string) => void;
};

export function ReportsPage({
  bootstrap,
  capabilities,
  capabilitiesLoading = false,
  capabilitiesError,
  onOpenShiftSlip,
}: ReportsPageProps) {
  const { isReachable } = useConnectivity();

  const availableTabs = useMemo(
    () =>
      REPORT_DEFINITIONS.filter((def) => capabilities.reports[def.key]?.can_view),
    [capabilities],
  );

  const [selectedTab, setSelectedTab] = useState<ReportKey>(
    () => availableTabs[0]?.key || "order_kitchen_performance",
  );

  const activeTab: ReportKey = availableTabs.some((t) => t.key === selectedTab)
    ? selectedTab
    : availableTabs[0]?.key || "order_kitchen_performance";

  const activeCapability = capabilities.reports[activeTab] || {
    can_view: false,
    can_export: false,
    can_print: false,
  };

  const defaultScopeCompany =
    capabilities.default_scope?.company ?? bootstrap.company ?? "";
  const defaultScopeRestaurant =
    capabilities.default_scope?.restaurant ??
    bootstrap.restaurant?.restaurant ??
    "";
  const defaultScopeBranch =
    capabilities.default_scope?.branch ?? bootstrap.restaurant?.branch ?? "";

  const identityKey = `${bootstrap.current_user || ""}::${bootstrap.pos_profile || ""}`;
  const initializedFor = useRef<string>("");

  const [draft, setDraft] = useState<ReportDraftFilters>(() =>
    createInitialDraftFilters({
      company: defaultScopeCompany,
      restaurant: defaultScopeRestaurant,
      branch: defaultScopeBranch,
      siteTimezone: capabilities.site_timezone,
      serverNow: capabilities.server_now,
    }),
  );

  // Reset reporting draft cleanly when identity/profile changes or server default scope arrives.
  useEffect(() => {
    const scopeSignature = `${identityKey}::${defaultScopeCompany}::${defaultScopeRestaurant}::${defaultScopeBranch}::${capabilities.site_timezone}`;
    if (initializedFor.current === scopeSignature) return;
    if (
      initializedFor.current.startsWith(`${identityKey}::`) &&
      (draft.company || draft.restaurant || draft.branch)
    ) {
      return;
    }
    initializedFor.current = scopeSignature;
    setDraft(
      createInitialDraftFilters({
        company: defaultScopeCompany,
        restaurant: defaultScopeRestaurant,
        branch: defaultScopeBranch,
        siteTimezone: capabilities.site_timezone,
        serverNow: capabilities.server_now,
      }),
    );
  }, [
    capabilities.server_now,
    capabilities.site_timezone,
    defaultScopeBranch,
    defaultScopeCompany,
    defaultScopeRestaurant,
    draft.branch,
    draft.company,
    draft.restaurant,
    identityKey,
  ]);

  const execution = useReportExecution({
    reportKey: activeTab,
    draft,
    canView: activeCapability.can_view,
    isReachable,
    user: bootstrap.current_user,
    posProfile: bootstrap.pos_profile,
  });

  if (capabilitiesLoading) {
    return (
      <section className="flex h-full items-center justify-center p-6 text-sm text-on-surface-variant">
        Verifying reporting permissions...
      </section>
    );
  }

  if (capabilitiesError) {
    return (
      <section className="p-6">
        <div
          role="alert"
          className="mx-auto flex max-w-2xl items-start gap-2 rounded-md border border-error bg-error-container p-4 text-sm text-on-error-container"
        >
          <AlertCircle className="mt-0.5 size-4 shrink-0" />
          <span>{capabilitiesError}</span>
        </div>
      </section>
    );
  }

  if (availableTabs.length === 0) {
    return (
      <section className="flex h-full items-center justify-center p-6">
        <div className="max-w-md rounded-lg border border-outline-variant bg-surface-container-low p-6 text-center">
          <BarChart3 className="mx-auto size-8 text-on-surface-variant" />
          <h2 className="mt-3 text-base font-semibold text-on-surface">
            Reporting access not granted
          </h2>
          <p className="mt-1.5 text-sm text-on-surface-variant">
            Your account does not currently have native Frappe Report permission
            for any restaurant reports. Ask an administrator to grant the
            required Report and reference DocType roles.
          </p>
        </div>
      </section>
    );
  }

  const activeDef = REPORT_DEFINITIONS_BY_KEY[activeTab];

  return (
    <section className="h-full overflow-y-auto overscroll-contain p-4 pb-24 sm:p-6 lg:pb-6">
      <div className="mx-auto max-w-7xl space-y-4">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <h1 className="text-xl font-semibold text-on-surface">
              Restaurant Reports
            </h1>
            <p className="mt-0.5 text-xs text-on-surface-variant">
              Reporting scope is independent of your active POS till ({bootstrap.pos_profile}).
              Selecting another restaurant or branch here never changes operational settings.
            </p>
          </div>
          {!isReachable ? (
            <div
              role="alert"
              className="inline-flex items-center gap-1.5 rounded-md border border-error bg-error-container px-3 py-1.5 text-xs font-medium text-on-error-container"
            >
              <WifiOff className="size-3.5" />
              Live connection required for reports
            </div>
          ) : null}
        </div>

        <div
          role="tablist"
          aria-label="Restaurant report tabs"
          className="flex flex-wrap gap-1 border-b border-outline-variant pb-2"
        >
          {availableTabs.map((tab) => {
            const active = tab.key === activeTab;
            return (
              <button
                key={tab.key}
                type="button"
                role="tab"
                aria-selected={active}
                onClick={() => setSelectedTab(tab.key)}
                className={cn(
                  "rounded-md px-3.5 py-2 text-sm font-medium transition-colors",
                  active
                    ? "bg-primary text-on-primary"
                    : "text-on-surface-variant hover:bg-surface-container-high hover:text-on-surface",
                )}
              >
                {tab.title}
              </button>
            );
          })}
        </div>

        <p className="text-xs text-on-surface-variant">{activeDef.description}</p>

        <ReportFilterBar
          reportKey={activeTab}
          draft={draft}
          onChange={(next, scopeChanged) => {
            setDraft(next);
            if (scopeChanged) {
              execution.invalidateResults();
            }
          }}
          onRun={execution.runReport}
          onRefresh={execution.refresh}
          loading={execution.loading}
          hasRun={execution.hasRun}
          isStale={execution.isStale}
          isReachable={isReachable}
          siteTimezone={capabilities.site_timezone}
          serverNow={capabilities.server_now}
        />

        {execution.error ? (
          <div
            role="alert"
            className="flex items-start gap-2 rounded-md border border-error bg-error-container p-3 text-sm text-on-error-container"
          >
            <AlertCircle className="mt-0.5 size-4 shrink-0" />
            <span>{execution.error}</span>
          </div>
        ) : null}

        {execution.data ? (
          <div className="space-y-4">
            <div className="flex flex-wrap items-start justify-between gap-3 rounded-lg border border-outline-variant bg-surface px-4 py-3">
              <div className="space-y-1 text-xs text-on-surface-variant">
                <p className="font-medium text-on-surface">
                  Applied scope: {String(execution.appliedPayload?.company || "")} ·{" "}
                  {String(execution.appliedPayload?.restaurant || "")} ·{" "}
                  {String(execution.appliedPayload?.branch || "")}
                </p>
                <p className="flex flex-wrap items-center gap-2">
                  <span className="inline-flex items-center gap-1">
                    <Clock className="size-3.5" />
                    Generated {formatTimestamp(execution.data.meta.generated_at)} (
                    {capabilities.site_timezone})
                  </span>
                  <span>·</span>
                  <span>Currency: {execution.data.meta.currency}</span>
                  {execution.data.meta.elapsed_ms !== undefined ? (
                    <>
                      <span>·</span>
                      <span>{execution.data.meta.elapsed_ms} ms</span>
                    </>
                  ) : null}
                </p>
                <p className="text-[11px]">{execution.data.meta.temporal_contract}</p>
              </div>

              <ReportActions
                reportKey={activeTab}
                capability={activeCapability}
                appliedFilters={execution.appliedPayload}
                disabled={execution.loading}
                isStale={execution.isStale}
                isReachable={isReachable}
              />
            </div>

            {activeTab === "order_kitchen_performance" ? (
              <OrderKitchenPerformance
                report={execution.data as OrderKitchenReportDTO}
              />
            ) : activeTab === "kitchen_exceptions_waste" ? (
              <KitchenExceptionsWaste
                report={execution.data as KitchenExceptionsReportDTO}
              />
            ) : (
              <RestaurantShiftSummary
                report={execution.data as ShiftSummaryReportDTO}
                onOpenShiftSlip={onOpenShiftSlip}
              />
            )}
          </div>
        ) : !execution.loading ? (
          <div className="rounded-lg border border-dashed border-outline-variant bg-surface-container-low p-8 text-center text-sm text-on-surface-variant">
            Configure your scope and date window above, then click{" "}
            <strong className="text-on-surface">Run report</strong> to execute live.
          </div>
        ) : (
          <div className="rounded-lg border border-outline-variant bg-surface-container-low p-8 text-center text-sm text-on-surface-variant">
            Running {activeDef.title}...
          </div>
        )}
      </div>
    </section>
  );
}
