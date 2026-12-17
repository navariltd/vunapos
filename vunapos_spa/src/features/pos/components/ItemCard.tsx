import { memo } from "react";
import { Loader2, Plus } from "lucide-react";

import { Button } from "../../../components/ui/Button";
import type { ItemDTO } from "../types";
import { formatAvailableStock, isCatalogueItemOutOfStock } from "../utils";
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

function CardAvailability({ item }: { item: ItemDTO }) {
  const tracked = !item.has_variants && (item.is_product_bundle || (item.is_stock_item ?? true)) && item.actual_qty != null;
  if (!item.is_qsr && !item.ordering_paused && !tracked) return null;
  const out = !item.is_qsr && tracked && Number(item.actual_qty) <= 0;
  const unavailable = item.ordering_paused || out || (item.is_qsr && item.recipe_available === false);
  const unknown = item.is_qsr && item.recipe_available == null;
  const label = unavailable ? "Out" : item.is_qsr ? "QSR" : formatAvailableStock(item, true);
  const title = item.ordering_paused ? item.availability_reason || "Ordering paused"
    : item.is_qsr ? unknown ? "Recipe availability not confirmed" : item.recipe_available ? "Ingredients available for one serving" : "Not enough ingredients for one serving"
    : out ? "Out of stock" : undefined;
  return (
    <div className="absolute left-1.5 top-1.5 z-10 inline-flex max-w-[calc(100%-0.75rem)] items-center gap-1 rounded-lg border border-outline-variant bg-surface px-2 py-0.5 text-xs font-semibold leading-4 tabular-nums text-on-surface" title={title}>
      <span aria-hidden="true" className={`size-2 shrink-0 rounded-full ${unavailable ? "bg-error" : unknown ? "bg-on-surface-variant" : "bg-success"}`} />
      <span className="truncate">{label}</span>
      {!item.is_qsr && tracked && !item.stock_info_disabled && <StockBalanceInfo item={item} placement="below" />}
    </div>
  );
}

export const ItemCard = memo(function ItemCard({ hidePricing, currency, disabled, ignoreStock, item, onAdd, pending }: ItemCardProps) {
  const outOfStock = isCatalogueItemOutOfStock(item);
  const isDisabled =
    disabled || pending || item.ordering_paused || (outOfStock && !ignoreStock);

  return (
    <div
      onClick={() => { if (!isDisabled) onAdd(item); }}
      className={`@container relative flex min-w-0 flex-col overflow-visible rounded-lg border border-outline-variant bg-surface transition-opacity duration-150 motion-reduce:transition-none has-[:focus-visible]:ring-2 has-[:focus-visible]:ring-primary ${isDisabled ? "cursor-not-allowed" : "cursor-pointer active:opacity-75"}`}
    >
      <CardAvailability item={item} />
      {item.is_product_bundle ? (
        <span className="pointer-events-none absolute right-2 top-10 min-[600px]:top-16 z-10 rounded-md bg-surface-container-high px-2 py-1 text-[10px] font-semibold text-on-surface">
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
        onKeyDown={(event) => {
          if (event.target === event.currentTarget && !isDisabled && (event.key === "Enter" || event.key === " ")) {
            event.preventDefault();
            onAdd(item);
          }
        }}
      >
        <div className="flex h-24 min-[600px]:h-32 shrink-0 items-center justify-center overflow-hidden rounded-t-lg bg-surface-container">
          {item.image ? (
            <img
              src={item.image}
              alt=""
              className="h-full w-full object-cover"
            />
          ) : null}
        </div>
        <div className="flex flex-1 flex-col gap-1 p-3">
          <div>
            <h3 title={item.item_name} className="min-h-[34px] min-[600px]:min-h-9 break-words line-clamp-2 text-[13px] leading-[17px] min-[600px]:text-sm min-[600px]:leading-[18px] font-semibold text-on-surface">
              {item.item_name}
            </h3>
            <p title={item.item_code} className="mt-1 truncate text-[11px] text-on-surface-variant">
              {item.item_code}
            </p>
          </div>
          {!hidePricing ? <ItemTaxLabel item={item} reserveSpace catalogue /> : null}
          <div className="mt-auto flex items-center justify-between gap-1">
            <div className="min-w-0 flex-1">
              {!hidePricing ? <ItemTaxPrice currency={currency} item={item} fit /> : null}
              {item.ordering_paused ? (
                <p
                  className="mt-1 text-xs font-medium text-error"
                  title={item.availability_reason || undefined}
                >
                  {item.availability_reason || "Temporarily unavailable"}
                </p>
              ) : null}
            </div>
            <Button
              data-sale-result
              size="icon"
              variant="tonal"
              className="shrink-0 rounded-lg"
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
