// Advisory only. Never use a client result to place or reserve an order.
type Parts = Record<string, number>;
export type StockSnapshot = {
  version: number; mapping_revision?: string; expires: number; balances: Parts;
  items: Record<string, { units: Parts; base: Parts; options: Record<string, Record<string, Parts>>;
    limits: Record<string, [number, number]> }>;
};
type Line = { item_code: string; qty: number; uom?: string | null;
  modifiers?: { group: string; option: string }[] | null; pricing_override?: unknown;
  serial_allocations?: unknown[]; batch_allocations?: unknown[] };
export function checkRound(snapshot: StockSnapshot | null | undefined, lines: Line[]): "fits" | "short" | "unknown" {
  if (snapshot?.version !== 1 || !(snapshot.expires > Date.now()) || lines.length > 500) return "unknown";
  const demand = new Map<string, number>();
  const add = (parts: Parts, factor: number) => {
    for (const [pool, qty] of Object.entries(parts)) {
      if (!(qty > 0) || !Number.isFinite(qty)) return false;
      demand.set(pool, (demand.get(pool) ?? 0) + qty * factor);
    }
    return true;
  };
  const seen = new Set<string>();
  for (const line of lines) {
    // Separate rows of the same item can be restricted by Selling Settings.
    if (seen.has(line.item_code)) return "unknown";
    seen.add(line.item_code);
    const spec = snapshot.items[line.item_code];
    if (!Object.prototype.hasOwnProperty.call(snapshot.items, line.item_code) || !line.uom ||
        !Number.isSafeInteger(line.qty) || line.qty <= 0 || line.pricing_override ||
        line.serial_allocations?.length || line.batch_allocations?.length) return "unknown";
    const factor = spec.units[line.uom];
    if (!(factor > 0) || !Number.isFinite(factor) || !add(spec.base, line.qty * factor)) return "unknown";
    const chosen = new Map<string, Set<string>>();
    for (const {group, option} of line.modifiers ?? []) {
      const parts = spec.options[group]?.[option];
      const selections = chosen.get(group) ?? new Set<string>();
      if (!parts || !Object.prototype.hasOwnProperty.call(spec.options[group], option) ||
          selections.has(option) || !add(parts, line.qty)) return "unknown";
      selections.add(option);
      chosen.set(group, selections);
    }
    for (const [group, [min, max]] of Object.entries(spec.limits)) {
      const count = chosen.get(group)?.size ?? 0;
      if (count < min || count > max) return "unknown";
    }
  }
  for (const [pool, qty] of demand) {
    const available = snapshot.balances[pool];
    if (!Number.isFinite(available)) return "unknown";
    if (qty > available + 0.000001) return "short";
  }
  return "fits";
}
