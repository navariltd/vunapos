import { useCallback, useMemo } from "react";
import { useFrappeGetCall } from "frappe-react-sdk";

import {
  extractFrappeErrorMessage,
  unwrapFrappeMessage,
  vunaMethods,
} from "../../../services/vunaApi";
import type { ReportingCapabilitiesDTO } from "../types";

export const EMPTY_CAPABILITIES: ReportingCapabilitiesDTO = {
  reports: {
    order_kitchen_performance: { can_view: false, can_export: false, can_print: false },
    kitchen_exceptions_waste: { can_view: false, can_export: false, can_print: false },
    restaurant_shift_summary: { can_view: false, can_export: false, can_print: false },
  },
  can_view_any_report: false,
  can_view_own_shift_history: false,
  can_print_shift_slip: false,
  can_lookup_other_shift_slips: false,
  site_timezone: "UTC",
  server_now: "",
  default_scope: null,
};

/**
 * Fetches server-driven reporting and shift-history capabilities for the active session.
 * Never persists sensitive capability results across logout or identity changes.
 * Fails closed (all false) on missing session, kiosk user, or server failure.
 */
export function useReportingCapabilities(
  user?: string | null,
  posProfile?: string | null,
  enabled = true,
) {
  const scopeKey = enabled && user ? `${user}::${posProfile || ""}` : null;
  const swrKey = scopeKey ? ["vunapos_reporting_capabilities", scopeKey] : null;

  const call = useFrappeGetCall<unknown>(
    vunaMethods.getReportingCapabilities,
    posProfile ? { pos_profile: posProfile } : {},
    swrKey,
    {
      revalidateOnFocus: false,
      revalidateOnReconnect: true,
      shouldRetryOnError: false,
      keepPreviousData: false,
      dedupingInterval: 1000,
    },
  );

  const decoded = useMemo(() => {
    if (!scopeKey || !call.data) {
      return { data: null as ReportingCapabilitiesDTO | null, error: null as string | null };
    }
    try {
      return {
        data: unwrapFrappeMessage<ReportingCapabilitiesDTO>(call.data),
        error: null as string | null,
      };
    } catch (err) {
      return {
        data: null as ReportingCapabilitiesDTO | null,
        error: extractFrappeErrorMessage(err, "Unable to verify reporting permissions."),
      };
    }
  }, [call.data, scopeKey]);

  const capabilities = decoded.data ?? EMPTY_CAPABILITIES;
  const isLoaded = Boolean(scopeKey && decoded.data);
  const error = call.error
    ? extractFrappeErrorMessage(call.error, "Unable to verify reporting permissions.")
    : decoded.error;

  const refresh = useCallback(() => {
    if (scopeKey) {
      void call.mutate();
    }
  }, [call, scopeKey]);

  return {
    capabilities,
    isLoading: Boolean(scopeKey) && call.isLoading,
    isLoaded,
    error,
    refresh,
  };
}
