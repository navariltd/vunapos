import { useEffect, useEffectEvent } from "react";

/** Only add a stable search match. A cleared scan, second match or locked cart cancels it. */
export function useMenuAutoAdd(query: string, match: string | null, add: () => void) {
  const addCurrent = useEffectEvent(add);
  useEffect(() => {
    if (!match || !query.trim()) return;
    const timer = window.setTimeout(() => addCurrent(), 300);
    return () => window.clearTimeout(timer);
  }, [match, query]);
}
