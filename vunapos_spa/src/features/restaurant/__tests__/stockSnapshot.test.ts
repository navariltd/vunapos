import { it, expect } from "vitest";
import { checkRound, type StockSnapshot } from "../stockSnapshot";
const data = (): StockSnapshot => ({
  version: 1, expires: Date.now() + 60000, balances: { milk: 1000, secondKitchen: 1000 },
  items: Object.fromEntries([["latte", 200], ["cappuccino", 150]].map(([name, qty]) => [name, {
    units: { Cup: 1, Pair: 2 }, base: { milk: Number(qty) },
    options: { add: { extraMilk: { milk: 60 } } }, limits: { add: [0,1] },
  }])),
});
const line = (item_code: string, qty: number, uom = "Cup") => ({ item_code, qty, uom });
it("counts the same milk across dishes, UOMs and add-ons; removing a cup frees its share", () => {
  const s = data(), latte = line("latte", 2, "Pair");
  expect(checkRound(s, [latte, line("cappuccino", 1)])).toBe("fits");
  expect(checkRound(s, [latte, line("cappuccino", 2)])).toBe("short");
  expect(checkRound(s, [latte, {...line("cappuccino", 1), modifiers: [{group:"add",option:"extraMilk"}]}])).toBe("short");
  expect(checkRound(s, [line("latte",3), line("cappuccino",2)])).toBe("fits");
  s.items.cappuccino.base = {secondKitchen:150};
  expect(checkRound(s, [latte, line("cappuccino", 2)])).toBe("fits");
});
it("defers to the server on missing balances, missing recipes, stale data or unknown units", () => {
  const s = data();
  expect(checkRound(s,[line("other",1)])).toBe("unknown");
  expect(checkRound(s,[line("latte",1,"Jug")])).toBe("unknown");
  expect(checkRound({...s, expires:0},[line("latte",1)])).toBe("unknown");
  expect(checkRound({...s, balances:{}},[line("latte",1)])).toBe("unknown");
});
