import { memo } from "react";
import { Loader2, Plus } from "lucide-react";

import { Button } from "../../../components/ui/Button";
import type { ItemDTO } from "../types";
import { formatAvailableStock } from "../utils";
import { ItemTaxLabel, ItemTaxPrice } from "./ItemTaxPrice";
import { StockBalanceInfo } from "./StockBalanceInfo";

type ItemCardProps = {
  hidePricing?: boolean;
  currency?: string;
  disabled?: boolean;
  ignoreStock?: boolean;
  pending?: boolean;
  item: ItemDTO;
  onAdd: (item: ItemDTO) => void;
};

export const ItemCard = memo(function ItemCard({ hidePricing, currency, disabled, ignoreStock, item, onAdd, pending }: ItemCardProps) {
  const outOfStock =
    !item.is_qsr &&
    !item.has_variants &&
    !item.is_product_bundle &&
    Boolean(item.is_stock_item ?? true) &&
    !item.allow_negative_stock &&
    item.actual_qty !== undefined &&
    Number(item.actual_qty || 0) <= 0;
  const isDisabled =
    disabled || item.ordering_paused || (outOfStock && !ignoreStock);

  return (
    <div
      className={`relative flex min-h-40 flex-col overflow-visible rounded-md border bg-surface-container-low transition-colors hover:bg-surface-container sm:min-h-44 ${
        pending ? "border-primary bg-primary/5" : "border-outline-variant"
      }`}
    >
      {item.is_product_bundle ? (
        <span className="pointer-events-none absolute left-[-29px] top-3 z-10 w-24 -rotate-45 bg-secondary-container py-1 text-center text-[9px] font-semibold uppercase tracking-wide text-on-secondary-container shadow-sm">
          Bundle
        </span>
      ) : null}
      <div
        className={`flex flex-1 flex-col text-left ${
          isDisabled ? "cursor-not-allowed" : "cursor-pointer"
        }`}
        role="button"
        tabIndex={isDisabled ? -1 : 0}
        aria-disabled={isDisabled}
        onClick={() => {
          if (!isDisabled) onAdd(item);
        }}
        onKeyDown={(event) => {
          if (!isDisabled && (event.key === "Enter" || event.key === " ")) {
            event.preventDefault();
            onAdd(item);
          }
        }}
      >
        <div className="flex h-32 shrink-0 items-center justify-center overflow-hidden rounded-t-md bg-surface-container sm:h-36">
          {item.image ? (
            <img
              src={item.image}
              alt=""
              className="h-full w-full object-cover"
            />
          ) : (
            <span className="px-4 text-center text-sm font-medium text-on-surface-variant">
              {item.item_name}
            </span>
          )}
        </div>
        <div className="flex flex-1 flex-col gap-2 p-3 sm:p-4">
          <div>
            <h3 className="line-clamp-2 text-sm font-semibold text-on-surface">
              {item.item_name}
            </h3>
            <p className="mt-1 text-xs text-on-surface-variant">
              {item.item_code}
            </p>
          </div>
          <div className="mt-auto flex items-center justify-between gap-3">
            <div className="min-w-0 flex-1">
              {!hidePricing ? <><ItemTaxLabel item={item} /><ItemTaxPrice currency={currency} item={item} /></> : null}
              {item.ordering_paused ? (
                <p
                  className="mt-1 text-xs font-medium text-error"
                  title={item.availability_reason || undefined}
                >
                  {item.availability_reason || "Temporarily unavailable"}
                </p>
              ) : null}
              {item.is_qsr ? (
                <span
                  title="Made to order. Ingredient availability is checked when adding and sending."
                  className="inline-flex rounded bg-primary-container px-2 py-0.5 text-xs font-semibold text-on-primary-container"
                >
                  QSR
                </span>
              ) : item.actual_qty !== undefined ? (
                <div
                  className={
                    outOfStock
                      ? "flex items-center gap-1 text-xs font-medium text-error"
                      : "flex items-center gap-1 text-xs text-on-surface-variant"
                  }
                >
                  <span>
                    {outOfStock ? "Out of stock" : formatAvailableStock(item)}
                  </span>
                  <StockBalanceInfo item={item} />
                </div>
              ) : null}
            </div>
            <Button
              size="sm"
              className={`size-9 shrink-0 p-0 ${
                pending ? "bg-primary-container text-on-primary-container" : ""
              }`}
              disabled={isDisabled}
              title={`Add ${item.item_name}`}
              aria-label={`Add ${item.item_name}`}
              onClick={(event) => {
                event.stopPropagation();
                onAdd(item);
              }}
            >
              {pending ? (
                <Loader2 className="size-4 animate-spin" />
              ) : (
                <Plus className="size-4" />
              )}
            </Button>
          </div>
        </div>
      </div>
    </div>
  );
});
