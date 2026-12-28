import { useEffect, useState } from "react";
import { useFrappePostCall } from "frappe-react-sdk";
import { unwrapVunaResponse } from "../../services/vunaApi";
import { stockMethods, type StockCapabilities } from "./types";

export function useStockAccess(
  context?: {
    current_user?: string | null;
    pos_profile?: string | null;
    warehouse?: string | null;
    navigation_access?: unknown;
    restaurant_roles?: string[] | null;
  } | null,
  enabled = true
) {
  const profile = enabled ? context?.pos_profile : null;
  const stockScope = JSON.stringify([
    context?.current_user,
    profile,
    context?.warehouse,
  ]);
  const revision = JSON.stringify([
    context?.navigation_access,
    context?.restaurant_roles,
  ]);
  const { call } = useFrappePostCall(stockMethods.capabilities);
  const [resolved, setResolved] = useState<{
    scope: string;
    data: StockCapabilities | null;
  }>();
  useEffect(() => {
    if (!profile) return;
    let active = true;
    let pending = false;
    const refresh = () => {
      if (pending || document.visibilityState === "hidden") return;
      pending = true;
      void call({ pos_profile: profile })
        .then((response) => {
          const data = unwrapVunaResponse<StockCapabilities>(response);
          if (active) setResolved({ scope: stockScope, data });
        })
        .catch((error: unknown) => {
          if (!active) return;
          const offline = !navigator.onLine || error instanceof TypeError;
          setResolved((last) =>
            offline && last?.scope === stockScope
              ? last
              : { scope: stockScope, data: null }
          );
        })
        .finally(() => {
          pending = false;
        });
    };
    refresh();
    document.addEventListener("visibilitychange", refresh);
    window.addEventListener("online", refresh);
    return () => {
      active = false;
      document.removeEventListener("visibilitychange", refresh);
      window.removeEventListener("online", refresh);
    };
  }, [call, profile, stockScope, revision]);
  return {
    stockScope,
    stock: profile && resolved?.scope === stockScope ? resolved.data : null,
    loading: Boolean(profile && resolved?.scope !== stockScope),
  };
}
