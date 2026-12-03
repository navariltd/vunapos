import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useFrappePostCall } from "frappe-react-sdk";

import {
  extractFrappeErrorMessage,
  getKitchenExceptionsReport,
  getOrderKitchenReport,
  getShiftSummaryReport,
  vunaMethods,
} from "../../../services/vunaApi";
import {
  buildReportPayload,
  serializeReportPayload,
  validateDraftFilters,
  type ReportDraftFilters,
} from "../reportFilters";
import type {
  KitchenExceptionsReportDTO,
  KitchenReportFilters,
  OrderKitchenReportDTO,
  ReportKey,
  ShiftReportFilters,
  ShiftSummaryReportDTO,
} from "../types";

export type ReportResultByKey = {
  order_kitchen_performance: OrderKitchenReportDTO;
  kitchen_exceptions_waste: KitchenExceptionsReportDTO;
  restaurant_shift_summary: ShiftSummaryReportDTO;
};

type ExecutionState<T> = {
  data: T | null;
  appliedPayload: Record<string, unknown> | null;
  appliedSignature: string;
  loading: boolean;
  error: string | null;
  hasRun: boolean;
};

function emptyState<T>(): ExecutionState<T> {
  return {
    data: null,
    appliedPayload: null,
    appliedSignature: "",
    loading: false,
    error: null,
    hasRun: false,
  };
}

/**
 * Explicit report execution hook (no auto-run on filter change, no polling, no persistence).
 * Enforces latest-request-wins across filter, report, identity, and profile changes,
 * and clears sensitive results immediately on logout, user/profile change, or permission loss.
 */
export function useReportExecution(params: {
  reportKey: ReportKey;
  draft: ReportDraftFilters;
  canView: boolean;
  isReachable: boolean;
  user?: string | null;
  posProfile?: string | null;
}) {
  const { reportKey, draft, canView, isReachable, user, posProfile } = params;
  const orderKitchenCall = useFrappePostCall<unknown>(vunaMethods.getOrderKitchenReport);
  const exceptionsCall = useFrappePostCall<unknown>(vunaMethods.getKitchenExceptionsReport);
  const shiftSummaryCall = useFrappePostCall<unknown>(vunaMethods.getShiftSummaryReport);

  const [state, setState] = useState<ExecutionState<ReportResultByKey[ReportKey]>>(emptyState);
  const requestSeq = useRef(0);
  const identityKey = `${user || ""}::${posProfile || ""}`;

  // Clear results immediately when switching report tab, losing permission, or changing user/profile.
  useEffect(() => {
    requestSeq.current += 1;
    setState(emptyState());
  }, [reportKey, canView, identityKey]);

  const currentPayload = useMemo(
    () => buildReportPayload(reportKey, draft),
    [reportKey, draft],
  );
  const currentSignature = useMemo(
    () => serializeReportPayload(currentPayload as Record<string, unknown>),
    [currentPayload],
  );

  const execute = useCallback(
    async (payload: KitchenReportFilters | ShiftReportFilters) => {
      if (!canView) {
        setState((prev) => ({
          ...prev,
          loading: false,
          error: "You do not have permission to run this report.",
        }));
        return;
      }
      if (!isReachable || (typeof navigator !== "undefined" && navigator.onLine === false)) {
        setState((prev) => ({
          ...prev,
          loading: false,
          error: "Live server connection is required to run reports.",
        }));
        return;
      }

      const seq = ++requestSeq.current;
      const signature = serializeReportPayload(payload as Record<string, unknown>);
      setState((prev) => ({ ...prev, loading: true, error: null }));

      try {
        let result: ReportResultByKey[ReportKey];
        if (reportKey === "order_kitchen_performance") {
          result = await getOrderKitchenReport(
            orderKitchenCall.call,
            payload as KitchenReportFilters,
          );
        } else if (reportKey === "kitchen_exceptions_waste") {
          result = await getKitchenExceptionsReport(
            exceptionsCall.call,
            payload as KitchenReportFilters,
          );
        } else {
          result = await getShiftSummaryReport(
            shiftSummaryCall.call,
            payload as ShiftReportFilters,
          );
        }

        if (seq !== requestSeq.current) return;
        setState({
          data: result,
          appliedPayload: payload as Record<string, unknown>,
          appliedSignature: signature,
          loading: false,
          error: null,
          hasRun: true,
        });
      } catch (err) {
        if (seq !== requestSeq.current) return;
        setState((prev) => ({
          ...prev,
          loading: false,
          error: extractFrappeErrorMessage(err, "Failed to execute report."),
        }));
      }
    },
    [
      canView,
      exceptionsCall.call,
      isReachable,
      orderKitchenCall.call,
      reportKey,
      shiftSummaryCall.call,
    ],
  );

  const runReport = useCallback(() => {
    const validationError = validateDraftFilters(reportKey, draft);
    if (validationError) {
      setState((prev) => ({ ...prev, error: validationError }));
      return;
    }
    void execute(currentPayload);
  }, [currentPayload, draft, execute, reportKey]);

  const refresh = useCallback(() => {
    if (state.appliedPayload) {
      void execute(state.appliedPayload as KitchenReportFilters | ShiftReportFilters);
      return;
    }
    runReport();
  }, [execute, runReport, state.appliedPayload]);

  const invalidateResults = useCallback(() => {
    requestSeq.current += 1;
    setState(emptyState());
  }, []);

  const isStale = Boolean(
    state.hasRun && state.appliedSignature && state.appliedSignature !== currentSignature,
  );

  return {
    data: state.data,
    appliedPayload: state.appliedPayload,
    loading: state.loading,
    error: state.error,
    hasRun: state.hasRun,
    isStale,
    runReport,
    refresh,
    invalidateResults,
  };
}
