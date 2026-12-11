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
  const label = unavailable ? "Out" : item.is_qsr ? "QSR" : formatAvailableStock(item);
  const title = item.ordering_paused ? item.availability_reason || "Ordering paused"
    : item.is_qsr ? unknown ? "Recipe availability not confirmed" : item.recipe_available ? "Ingredients available for one serving" : "Not enough ingredients for one serving"
    : out ? "Out of stock" : undefined;
  return (
    <div className="absolute left-2 top-2 z-10 inline-flex items-center gap-1.5 rounded-md bg-surface px-2 py-1 text-sm font-semibold leading-5 tabular-nums text-on-surface shadow-sm ring-1 ring-inset ring-outline-variant" title={title}>
      <span aria-hidden="true" className={`size-2 shrink-0 rounded-full ${unavailable ? "bg-red-600" : unknown ? "bg-neutral-400" : "bg-green-600"}`} />
      {label}
      {!item.is_qsr && tracked && <StockBalanceInfo item={item} placement="below" />}
    </div>
  );
}

export const ItemCard = memo(function ItemCard({ hidePricing, currency, disabled, ignoreStock, item, onAdd, pending }: ItemCardProps) {
  const outOfStock = isCatalogueItemOutOfStock(item);
  const isDisabled =
    disabled || item.ordering_paused || (outOfStock && !ignoreStock);

  return (
    <div
      className={`relative flex min-h-40 flex-col overflow-visible rounded-md border bg-surface-container-low transition-colors hover:bg-surface-container focus-within:ring-2 focus-within:ring-primary sm:min-h-44 ${
        pending ? "border-primary bg-primary/5" : "border-outline-variant"
      }`}
    >
      <CardAvailability item={item} />
      {item.is_product_bundle ? (
        <span className="pointer-events-none absolute right-2 top-2 z-10 rounded-md bg-secondary-container px-2 py-1 text-xs font-semibold text-on-secondary-container">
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
            </div>
            <Button
              data-sale-result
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
