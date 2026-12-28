import { useEffect, useState } from "react";
import { useFrappePostCall } from "frappe-react-sdk";

import type { CustomerDTO } from "../types";
import { searchCustomers, vunaMethods } from "../../../services/vunaApi";
import { customerRepository } from "../../../lib/repositories/customerRepository";
import { profileRepository } from "../../../lib/repositories/profileRepository";
import { useRuntimeCacheStore } from "../../../lib/stores/runtimeCacheStore";

// Search the current server-hydrated in-memory customer snapshot. New customers are
// written to it by useCustomerCreate, so they are found at once.
export function useCustomerSearch(
  query: string,
  posProfile?: string,
  enabled = true,
) {
  const searchCall = useFrappePostCall(vunaMethods.searchCustomers);
  const [debouncedQuery, setDebouncedQuery] = useState(query);
  const [result, setResult] = useState<{
    query: string;
    profile?: string;
    customers: CustomerDTO[];
    error?: string;
  }>();
  const [retry, setRetry] = useState(0);
  const revision = useRuntimeCacheStore((state) => state.revision);

  useEffect(() => {
    if (!enabled) return;
    const timeout = window.setTimeout(() => {
      setDebouncedQuery(query);
    }, 300);

    return () => window.clearTimeout(timeout);
  }, [query, enabled]);

  useEffect(() => {
    if (!enabled) return;
    let cancelled = false;
    void profileRepository
      .getActive()
      .then(async (profile) => {
        // Never search another active profile's cached customer snapshot.
        const matchesProfile = !posProfile || profile?.name === posProfile;
        const rows = matchesProfile
          ? await customerRepository.search(
              debouncedQuery,
              20,
              profile?.customer_groups,
              profile?.phone_isd,
            )
          : [];
        if (
          rows.length ||
          (!debouncedQuery.trim() && matchesProfile) ||
          !posProfile
        )
          return rows;
        return await searchCustomers(searchCall.call, {
          query: debouncedQuery,
          limit: 20,
          pos_profile: posProfile,
        });
      })
      .then((rows) => {
        if (!cancelled)
          setResult({
            query: debouncedQuery,
            profile: posProfile,
            customers: rows as CustomerDTO[],
          });
      })
      .catch(() => {
        if (!cancelled)
          setResult({
            query: debouncedQuery,
            profile: posProfile,
            customers: [],
            error:
              "Could not search customers. Check your connection and retry.",
          });
      });
    return () => {
      cancelled = true;
    };
  }, [debouncedQuery, posProfile, revision, searchCall.call, enabled, retry]);

  const current = result?.query === query && result?.profile === posProfile;
  return {
    customers: current ? (result?.customers ?? []) : [],
    isLoading: enabled && !current,
    error: current ? result?.error : undefined,
    search: () => setRetry((value) => value + 1),
  };
}
