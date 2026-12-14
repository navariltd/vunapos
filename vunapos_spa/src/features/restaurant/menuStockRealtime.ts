import type { KitchenSocket } from "./kitchenRealtime";
import type { StockSnapshot } from "./stockSnapshot";
import type { MenuDTO } from "./types";

type Reply = {
  mapping_revision: string;
  expires: number;
  balances: Record<string, number>;
};
const event = "vunapos_menu_stock_changed";

/** Merge absolute quantities. An omitted or inaccessible bin is unknown, never zero. */
export function updateMenuBalances(
  menu: MenuDTO,
  ids: string[],
  reply: Reply,
  verifiedUntil?: number
): MenuDTO {
  const s = menu.stock_snapshot;
  if (!s || s.mapping_revision !== reply.mapping_revision) return menu;
  const balances = { ...s.balances };
  const changed = new Set(
    ids.filter((id) => s.balances[id] !== reply.balances[id])
  );
  const requested = new Set(ids);
  const coversSnapshot = Object.keys(s.balances).every(id => requested.has(id)) &&
    ids.length > 0 && ids.every(id => Number.isFinite(reply.balances[id]));
  const expires = verifiedUntil ?? (coversSnapshot ? reply.expires : Math.min(s.expires, reply.expires));
  if (!changed.size && expires === s.expires) return menu;
  for (const id of changed) {
    if (Number.isFinite(reply.balances[id])) balances[id] = reply.balances[id];
    else delete balances[id];
  }
  const items = menu.items.map((item) => {
    const parts = Object.entries(s.items[item.item_code]?.base ?? {});
    if (!parts.some(([id]) => changed.has(id))) return item;
    if (!item.is_qsr) return { ...item, actual_qty: balances[parts[0][0]] };
    const factor = item.conversion_factor || 1;
    const available = parts.every(([id]) => Number.isFinite(balances[id]))
      ? parts.every(([id, qty]) => balances[id] + 0.000001 >= qty * factor)
      : undefined;
    return { ...item, recipe_available: available };
  });
  // A partial refresh must not extend the lifetime of untouched balances.
  return { ...menu, items, stock_snapshot: { ...s, balances, expires } };
}

export function subscribeMenuStock(
  socket: Pick<KitchenSocket, "on" | "off">,
  snapshot: StockSnapshot,
  read: (ids: string[]) => Promise<Reply>,
  apply: (ids: string[], reply: Reply, verifiedUntil?: number) => void,
  onError: (error: unknown, ids: string[]) => void
) {
  const revision = snapshot.mapping_revision;
  const known = new Set(Object.keys(snapshot.balances));
  const deadlines = new Map([...known].map(id => [id, snapshot.expires]));
  let active = true,
    running = false;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const pending = new Set<string>();
  function schedule(ids: Iterable<string>) {
    if (!active) return;
    for (const id of ids) if (known.has(id)) pending.add(id);
    if (!running && timer === undefined && pending.size)
      timer = setTimeout(drain, 60);
  }
  async function drain() {
    timer = undefined;
    running = true;
    try {
      while (active && pending.size) {
        const ids = Array.from(pending).slice(0, 200);
        for (const id of ids) pending.delete(id);
        try {
          const reply = await read(ids);
          if (active && reply.mapping_revision === revision) {
            for (const id of ids) deadlines.set(id, Number.isFinite(reply.balances[id]) ? reply.expires : 0);
            apply(ids, reply, Math.min(...deadlines.values()));
          }
        } catch (err) {
          if (active) onError(err, ids);
        }
      }
    } finally {
      running = false;
    }
  }
  const hint = (value: unknown) => {
    const data = value as {
      mapping_revision?: unknown;
      pool_ids?: unknown;
    } | null;
    if (
      data &&
      data.mapping_revision === revision &&
      Array.isArray(data.pool_ids)
    )
      schedule(data.pool_ids);
  };
  const catchUp = () => schedule(known);
  socket.on(event, hint);
  socket.on("connect", catchUp);
  catchUp(); // Register this menu's visible pools and close the initial handoff gap.
  const catchUpVisible = () => { if (!document.hidden) catchUp(); };
  const interval = setInterval(catchUpVisible, 45000);
  document.addEventListener("visibilitychange", catchUpVisible);
  return () => {
    active = false;
    clearInterval(interval);
    document.removeEventListener("visibilitychange", catchUpVisible);
    clearTimeout(timer);
    socket.off(event, hint);
    socket.off("connect", catchUp);
  };
}
