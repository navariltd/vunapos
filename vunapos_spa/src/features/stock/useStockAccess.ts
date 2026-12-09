import { useEffect, useState } from "react";
import { useFrappePostCall } from "frappe-react-sdk";
import { unwrapVunaResponse } from "../../services/vunaApi";
import { stockMethods, type StockCapabilities } from "./types";

export function useStockAccess(context?: {
  current_user?: string | null;
  pos_profile?: string | null;
  warehouse?: string | null;
} | null, enabled = true) {
  const profile = enabled ? context?.pos_profile : null;
  const stockScope = JSON.stringify([context?.current_user, profile, context?.warehouse]);
  const { call } = useFrappePostCall(stockMethods.capabilities);
  const [resolved, setResolved] = useState<{ scope: string; data: StockCapabilities | null }>();
  useEffect(() => {
    if (!profile) return;
    let active = true;
    void call({ pos_profile: profile }).then(response => {
      const data = unwrapVunaResponse<StockCapabilities>(response);
      if (active) setResolved({ scope: stockScope, data });
    }).catch(() => {
      if (active) setResolved({ scope: stockScope, data: null });
    });
    return () => { active = false; };
  }, [call, profile, stockScope]);
  return { stockScope, stock: profile && resolved?.scope === stockScope ? resolved.data : null,
    loading: Boolean(profile && resolved?.scope !== stockScope) };
}
