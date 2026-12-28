import { useMemo, useState } from "react";

/** Retain only pages from the active query; replace refreshed pages and deduplicate rows. */
export function useHistoryPages<T extends { invoices: { name: string; doctype?: string }[]; has_more: boolean }>(
  scope: string, start: number, page: T | null,
) {
  const [snapshot, setSnapshot] = useState<{ scope: string; start: number; page: T | null; pages: Record<number, T> }>({ scope, start, page, pages: page ? { [start]: page } : {} });
  let current = snapshot;
  if (snapshot.scope !== scope || start < snapshot.start) {
    current = { scope, start, page, pages: page ? { [start]: page } : {} };
    setSnapshot(current);
  } else if (page && (snapshot.page !== page || snapshot.start !== start)) {
    current = { scope, start, page, pages: start === 0 ? { 0: page } : { ...snapshot.pages, [start]: page } };
    setSnapshot(current);
  }
  const pages = current.pages;
  return useMemo(() => {
    const offsets = Object.keys(pages).map(Number).sort((a, b) => a - b);
    if (!offsets.length) return { data: null, loadedStart: -1 };
    const loadedStart = offsets[offsets.length - 1];
    const latest = pages[loadedStart];
    const rows = new Map<string, T["invoices"][number]>();
    for (const offset of offsets) for (const row of pages[offset].invoices) rows.set(row.doctype + ":" + row.name, row);
    return { data: { ...latest, invoices: Array.from(rows.values()) } as T, loadedStart };
  }, [pages]);
}
