import { memo } from "react";
import { Loader2, Plus } from "lucide-react";

import { Button } from "../../../components/ui/Button";
import type { ItemDTO } from "../types";
import { formatAvailableStock, isCatalogueItemOutOfStock } from "../utils";
import { ItemTaxLabel, ItemTaxPrice } from "./ItemTaxPrice";
import { StockBalanceInfo } from "./StockBalanceInfo";

type ItemListRowProps = {
  hidePricing?: boolean;
  currency?: string;
  disabled?: boolean;
  ignoreStock?: boolean;
  pending?: boolean;
  item: ItemDTO;
  onAdd?: (item: ItemDTO) => void;
};

export const ItemListRow = memo(function ItemListRow({
  hidePricing,
  currency,
  disabled,
  ignoreStock,
  item,
  onAdd,
  pending,
}: ItemListRowProps) {
  const outOfStock = isCatalogueItemOutOfStock(item);
  const isDisabled =
    disabled || pending || item.ordering_paused || (outOfStock && !ignoreStock);

  const Name = onAdd ? "button" : "div";
  return (
    <div
      className={`grid ${onAdd ? "cursor-pointer hover:bg-surface-container has-[:focus-visible]:ring-2 has-[:focus-visible]:ring-inset has-[:focus-visible]:ring-primary" : ""} ${onAdd && !isDisabled ? "active:opacity-75" : ""} grid-cols-[minmax(0,1fr)_auto_auto] items-center gap-3 border-b border-outline-variant px-3 py-3 transition-opacity duration-150 motion-reduce:transition-none sm:grid-cols-[minmax(0,1fr)_9rem_10rem_5rem] sm:px-4`}
      onClick={() => {
        if (!isDisabled) onAdd?.(item);
      }}
    >
      <Name
        data-sale-result={onAdd ? true : undefined}
        type={onAdd ? "button" : undefined}
        className="min-w-0 text-left disabled:cursor-not-allowed"
        disabled={onAdd && isDisabled}
        onClick={(event) => {
          event.stopPropagation();
          onAdd?.(item);
        }}
      >
        <span className="block whitespace-normal text-sm font-semibold text-on-surface [overflow-wrap:anywhere]">
          {item.item_name}
        </span>
        {item.is_product_bundle ? (
          <span className="mt-1 inline-flex rounded-full bg-secondary-container px-2 py-0.5 text-[10px] font-semibold uppercase tracking-wide text-on-secondary-container">
            Bundle
          </span>
        ) : null}
        <span className="block truncate text-xs text-on-surface-variant">
          {[
            item.item_code,
            item.item_group,
            item.uom || item.sales_uom || item.stock_uom,
          ]
            .filter(Boolean)
            .join(" · ")}
        </span>
        {!hidePricing ? <ItemTaxLabel item={item} reserveSpace /> : null}
        {item.ordering_paused ? (
          <span className="block text-xs font-medium text-error">
            {item.availability_reason || "Temporarily unavailable"}
          </span>
        ) : null}
      </Name>
      <div className="min-w-0 max-w-32 text-right tabular-nums sm:order-none sm:text-left">
        {!hidePricing ? (
          <ItemTaxPrice currency={currency} item={item} align="right" />
        ) : null}
        <div
          className={
            outOfStock
              ? "flex items-center justify-end gap-1 text-xs font-medium text-error sm:hidden"
              : "flex items-center justify-end gap-1 text-xs text-on-surface-variant sm:hidden"
          }
        >
          <span className="truncate">
            {item.is_qsr
              ? "QSR · Made to order"
              : outOfStock
                ? "Out of stock"
                : item.actual_qty === undefined
                  ? ""
                  : formatAvailableStock(item, true)}
          </span>
          {!item.is_qsr && !item.stock_info_disabled && item.actual_qty !== undefined ? (
            <StockBalanceInfo item={item} />
          ) : null}
        </div>
      </div>
      <div
        className={
          outOfStock
            ? "hidden items-center gap-1 pl-6 text-left text-sm font-medium text-error sm:flex"
            : "hidden items-center gap-1 pl-6 text-left text-sm text-on-surface-variant sm:flex"
        }
      >
        <span className="truncate">
          {item.is_qsr
            ? "QSR · Made to order"
            : outOfStock
              ? "Out of stock"
              : item.actual_qty === undefined
                ? "—"
                : formatAvailableStock(item, true)}
        </span>
        {!item.is_qsr && !item.stock_info_disabled && item.actual_qty !== undefined ? (
          <StockBalanceInfo item={item} />
        ) : null}
      </div>
      {onAdd && (
        <Button
          size="icon"
          variant="tonal"
          className="flex shrink-0 gap-1 rounded-lg sm:w-auto sm:px-2"
          disabled={isDisabled}
          onClick={(event) => {
            event.stopPropagation();
            onAdd?.(item);
          }}
          aria-label={`Add ${item.item_name}`}
        >
          {pending ? (
            <Loader2 className="size-4 animate-spin" />
          ) : (
            <Plus className="size-4" />
          )}{" "}
          <span className="hidden sm:inline">{pending ? "Adding" : "Add"}</span>
        </Button>
      )}
    </div>
  );
});
