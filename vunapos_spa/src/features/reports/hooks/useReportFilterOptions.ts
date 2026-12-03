import { useCallback, useEffect, useRef, useState } from "react";
import { useFrappePostCall } from "frappe-react-sdk";

import {
  extractFrappeErrorMessage,
  getReportingFilterOptions,
  vunaMethods,
} from "../../../services/vunaApi";
import type {
  FilterOptionItem,
  ReportFilterOptionField,
  ReportKey,
} from "../types";

type UseReportFilterOptionsParams = {
  reportKey: ReportKey;
  field: ReportFilterOptionField;
  scope?: Record<string, string | undefined>;
  enabled: boolean;
  pageSize?: number;
};

type OptionState = {
  key: string;
  items: FilterOptionItem[];
  nextCursor: string | null;
  loading: boolean;
  error: string | null;
};

/**
 * Permission-aware, parent-scoped, paginated filter option discovery.
 * Tags results by query key and monotonic request sequence so stale responses across
 * scope/report/search changes are discarded immediately.
 */
export function useReportFilterOptions({
  reportKey,
  field,
  scope,
  enabled,
  pageSize = 50,
}: UseReportFilterOptionsParams) {
  const { call } = useFrappePostCall<unknown>(vunaMethods.getReportingFilterOptions);
  const [search, setSearch] = useState("");
  const scopeKey = JSON.stringify(scope || {});
  const queryKey = `${reportKey}::${field}::${scopeKey}::${search}`;

  const [state, setState] = useState<OptionState>({
    key: "",
    items: [],
    nextCursor: null,
    loading: false,
    error: null,
  });
  const requestSeq = useRef(0);

  const fetchPage = useCallback(
    async (cursor: string | null, searchTerm: string, append: boolean, activeKey: string) => {
      if (!enabled) return;
      const seq = ++requestSeq.current;
      setState((prev) => ({
        key: activeKey,
        items: prev.key === activeKey && append ? prev.items : [],
        nextCursor: prev.key === activeKey && append ? prev.nextCursor : null,
        loading: true,
        error: null,
      }));
      try {
        const parsedScope = JSON.parse(scopeKey) as Record<string, string | undefined>;
        const page = await getReportingFilterOptions(call, {
          report_key: reportKey,
          field,
          scope: parsedScope,
          search: searchTerm || undefined,
          cursor,
          page_size: pageSize,
        });
        if (seq !== requestSeq.current) return;
        setState((prev) => ({
          key: activeKey,
          items:
            prev.key === activeKey && append
              ? [...prev.items, ...page.items]
              : page.items,
          nextCursor: page.next_cursor,
          loading: false,
          error: null,
        }));
      } catch (err) {
        if (seq !== requestSeq.current) return;
        setState((prev) => ({
          key: activeKey,
          items: prev.key === activeKey && append ? prev.items : [],
          nextCursor: null,
          loading: false,
          error: extractFrappeErrorMessage(err, `Unable to load ${field} options.`),
        }));
      }
    },
    [call, enabled, field, pageSize, reportKey, scopeKey],
  );

  useEffect(() => {
    let cancelled = false;
    const seq = ++requestSeq.current;
    if (!enabled) return () => { cancelled = true; };

    const parsedScope = JSON.parse(scopeKey) as Record<string, string | undefined>;
    void getReportingFilterOptions(call, {
      report_key: reportKey,
      field,
      scope: parsedScope,
      search: search || undefined,
      cursor: null,
      page_size: pageSize,
    })
      .then((page) => {
        if (cancelled || seq !== requestSeq.current) return;
        setState({
          key: queryKey,
          items: page.items,
          nextCursor: page.next_cursor,
          loading: false,
          error: null,
        });
      })
      .catch((err) => {
        if (cancelled || seq !== requestSeq.current) return;
        setState({
          key: queryKey,
          items: [],
          nextCursor: null,
          loading: false,
          error: extractFrappeErrorMessage(err, `Unable to load ${field} options.`),
        });
      });

    return () => {
      cancelled = true;
    };
  }, [call, enabled, field, pageSize, queryKey, reportKey, scopeKey, search]);

  const active = enabled && state.key === queryKey;
  const items = active ? state.items : [];
  const nextCursor = active ? state.nextCursor : null;
  const loading = enabled ? (state.key === queryKey ? state.loading : true) : false;
  const error = active ? state.error : null;

  const loadMore = useCallback(() => {
    if (!loading && nextCursor) {
      void fetchPage(nextCursor, search, true, queryKey);
    }
  }, [fetchPage, loading, nextCursor, queryKey, search]);

  return {
    items,
    nextCursor,
    hasMore: Boolean(nextCursor),
    loading,
    error,
    search,
    setSearch,
    loadMore,
    reload: () => void fetchPage(null, search, false, queryKey),
  };
}
