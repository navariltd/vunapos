import { Info } from "lucide-react";

import type { ItemDTO } from "../types";
import { formatStockBalanceTooltip } from "../utils";

type StockBalanceInfoProps = {
  placement?: "above" | "below";
  item: Pick<ItemDTO, "actual_qty" | "stock_uom" | "sales_uom" | "uom" | "conversion_factor">;
};

export function StockBalanceInfo({ item, placement = "above" }: StockBalanceInfoProps) {
  const message = formatStockBalanceTooltip(item);
  if (!message) return null;

  return (
    <span className={`group inline-flex shrink-0 ${placement === "above" ? "relative" : ""}`}>
      <button
        type="button"
        className="inline-flex size-4 cursor-pointer items-center justify-center rounded-full text-on-surface-variant transition-colors hover:bg-surface-container-high hover:text-on-surface focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary"
        aria-label="View stock balance details"
        onClick={(event) => event.stopPropagation()}
        onKeyDown={(event) => event.stopPropagation()}
      >
        <Info className="size-3.5" aria-hidden="true" />
      </button>
      <span
        role="tooltip"
        className={`pointer-events-none absolute z-50 hidden w-max max-w-56 rounded-md bg-neutral-900 px-2.5 py-2 text-left text-xs font-medium leading-4 text-white shadow-lg group-hover:block group-focus-within:block dark:bg-neutral-100 dark:text-neutral-900 ${placement === "below" ? "top-full left-0 mt-2 [max-width:min(14rem,calc(100cqi-1rem))] break-words" : "bottom-full left-1/2 mb-2 -translate-x-1/2"}`}
      >
        {message}
        {placement === "above" && <span className="absolute left-1/2 top-full -translate-x-1/2 border-4 border-transparent border-t-neutral-900 dark:border-t-neutral-100" />}
      </span>
    </span>
  );
}
