// @vitest-environment jsdom
import { afterEach, expect, it, vi } from "vitest";
import { subscribeMenuStock, updateMenuBalances } from "../menuStockRealtime";
import { checkRound, type StockSnapshot } from "../stockSnapshot";
import type { MenuDTO } from "../types";

afterEach(() => vi.useRealTimers());

it("catches a missed hint with a balance-only read and stops polling on disposal", async () => {
  vi.useFakeTimers();
  const reply = { mapping_revision: "r", expires: Date.now() + 60000, balances: { milk: 4 } };
  const read = vi.fn(async () => reply);
  const stop = subscribeMenuStock({ on: vi.fn(), off: vi.fn() }, {
    version: 1, ...reply, items: {},
  }, read, vi.fn(), vi.fn());
  await vi.advanceTimersByTimeAsync(45100);
  expect(read.mock.calls).toEqual([[["milk"]], [["milk"]]]);
  stop();
  await vi.advanceTimersByTimeAsync(45000);
  expect(read).toHaveBeenCalledTimes(2);
});

it("rechecks an existing latte and its badge without replacing the menu or the cart", () => {
  const s: StockSnapshot = {
    version: 1,
    mapping_revision: "m",
    expires: Date.now() + 60000,
    balances: { milk: 2, other: 10 },
    items: {
      latte: { base: { milk: 1 }, units: { cup: 1 }, options: {}, limits: {} },
    },
  };
  const menu = {
    stock_snapshot: s,
    items: [
      { item_code: "latte", is_qsr: true, recipe_available: true },
      { item_code: "cake" },
    ],
  } as MenuDTO;
  const cart = [{ item_code: "latte", qty: 1, uom: "cup" }];
  const reply = {
    mapping_revision: "m",
    expires: s.expires + 10000,
    balances: { milk: 0 },
  };
  expect(checkRound(s, cart)).toBe("fits");
  const updated = updateMenuBalances(menu, ["milk"], reply);
  expect(checkRound(updated.stock_snapshot, cart)).toBe("short");
  expect(updated.items[0].recipe_available).toBe(false);
  expect(updated.items[1]).toBe(menu.items[1]);
  expect(updated.stock_snapshot?.expires).toBe(s.expires);
  expect(updateMenuBalances(menu, ["milk","other"], {
    ...reply, balances: {milk: 0, other: 10},
  }).stock_snapshot?.expires).toBe(reply.expires);
  expect(
    updateMenuBalances(menu, ["milk"], { ...reply, mapping_revision: "old" })
  ).toBe(menu);
  const missing = updateMenuBalances(updated, ["milk"], {
    ...reply,
    balances: {},
  });
  expect(checkRound(missing.stock_snapshot, cart)).toBe("unknown");
  expect(missing.items[0].recipe_available).toBeUndefined();
});

it("subscribes in batches, coalesces bursts during a read, and discards late replies on cleanup", async () => {
  vi.useFakeTimers();
  const listeners = new Map<string, (data: unknown) => void>();
  const socket = {
    on: (e: string, f: (d: unknown) => void) => listeners.set(e, f),
    off: (e: string) => listeners.delete(e),
  };
  const reply = {
    mapping_revision: "m",
    balances: {},
    expires: Date.now() + 60000,
  };
  let finish!: (r: typeof reply) => void;
  const read = vi.fn<(ids: string[]) => Promise<typeof reply>>(
    () =>
      new Promise((resolve) => {
        finish = resolve;
      })
  );
  const apply = vi.fn();
  const snapshot = {
    version: 1,
    mapping_revision: "m",
    expires: reply.expires,
    items: {},
    balances: Object.fromEntries(
      Array.from({ length: 201 }, (_, i) => [String(i), 1])
    ),
  };
  const stop = subscribeMenuStock(socket, snapshot, read, apply, vi.fn());
  await vi.advanceTimersByTimeAsync(60);
  expect(read.mock.calls[0][0]).toHaveLength(200);
  const notify = (revision: string, ids: string[]) =>
    listeners.get("vunapos_menu_stock_changed")!({
      mapping_revision: revision,
      pool_ids: ids,
    });
  notify("old", ["12"]);
  notify("m", ["0", "1", "0"]);
  notify("m", ["1", "99", "foreign"]);
  finish(reply);
  await vi.advanceTimersByTimeAsync(0);
  expect(read.mock.calls[1][0]).toEqual(["200", "0", "1", "99"]);
  finish(reply);
  await vi.advanceTimersByTimeAsync(0);
  listeners.get("connect")!(undefined);
  await vi.advanceTimersByTimeAsync(60);
  expect(read.mock.calls[2][0]).toHaveLength(200);
  stop();
  finish(reply);
  await vi.advanceTimersByTimeAsync(0);
  expect(apply).toHaveBeenCalledTimes(2);
  expect(listeners.size).toBe(0);
});

it("renews a large snapshot only when its last pool has been checked", async () => {
  vi.useFakeTimers();
  const balances = Object.fromEntries(Array.from({ length: 201 }, (_, i) => [String(i), 1]));
  const snapshot = { version: 1, mapping_revision: "r", expires: 100, items: {}, balances };
  const apply = vi.fn();
  const read = async (ids: string[]) => ({
    mapping_revision: "r",
    expires: ids.length === 200 ? 200 : 220,
    balances: Object.fromEntries(ids.map(id => [id, 1])),
  });
  const stop = subscribeMenuStock({ on: vi.fn(), off: vi.fn() }, snapshot, read, apply, vi.fn());
  try {
    await vi.advanceTimersByTimeAsync(61);
    expect(apply.mock.calls.map(([ids, , expiry]) => [ids.length, expiry])).toEqual([[200, 100], [1, 200]]);
  } finally {
    stop();
  }
});
