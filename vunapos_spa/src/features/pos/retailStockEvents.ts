// Local commits must refresh visible balances even without a working socket.
export const RETAIL_STOCK_COMMITTED = "vunapos:retail-stock-committed";
export function notifyRetailStockCommitted(profile: string, codes: string[]) {
  window.dispatchEvent(new CustomEvent(RETAIL_STOCK_COMMITTED, {detail: {profile, codes}}));
}
