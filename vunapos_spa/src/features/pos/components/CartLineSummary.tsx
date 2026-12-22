import { useRef, useState, type ReactNode } from "react";
import { AlertCircle, ChevronDown, Minus, Plus, Trash2 } from "lucide-react";
import type { InvoiceItemDTO } from "../types";
import { formatCurrency } from "../utils";

type Props = {
  item: InvoiceItemDTO;
  lineId: string;
  expanded?: boolean;
  disabled?: boolean;
  quantityLocked?: boolean;
  quantityErrorId?: string;
  lastAdded?: boolean;
  unitPicker?: ReactNode;
  currency?: string;
  financials?: ReactNode;
  onToggle?: (id: string) => void;
  onRemove: (id: string) => void;
  onUpdateQty: (id: string, qty: number) => Promise<void>;
};

export function CartLineSummary({
  item,
  lineId,
  expanded,
  disabled,
  currency,
  financials,
  quantityLocked,
  quantityErrorId,
  lastAdded,
  unitPicker,
  onToggle,
  onRemove,
  onUpdateQty,
}: Props) {
  const toggle = item.is_free_item ? undefined : onToggle;
  const Title = toggle ? "button" : "div";
  const cancelBlur = useRef(false);
  const itemDisabled = Boolean(disabled || item.is_free_item);
  const [quantityDraft, setQuantityDraft] = useState<{
    rowName: string;
    sourceQty: number;
    value: string;
  } | null>(null);
  const [quantityError, setQuantityError] = useState<string | null>(null);
  const quantity =
    quantityDraft?.rowName === lineId && quantityDraft.sourceQty === item.qty
      ? quantityDraft.value
      : String(item.qty);
  const setQuantity = (value: string, sourceQty = item.qty) => {
    setQuantityError(null);
    setQuantityDraft({ rowName: lineId, sourceQty, value });
  };

  const quantityErrorMessage = (error: unknown) =>
    error instanceof Error ? error.message : "Unable to update the quantity.";

  const updateQuantity = async (nextQuantity: number) => {
    setQuantityError(null);
    try {
      await onUpdateQty(lineId, nextQuantity);
      setQuantityDraft(null);
    } catch (error) {
      setQuantityDraft(null);
      setQuantityError(quantityErrorMessage(error));
    }
  };

  const commitQuantity = async () => {
    const nextQuantity = Number(quantity);
    if (!Number.isFinite(nextQuantity) || nextQuantity <= 0) {
      setQuantity(String(item.qty));
      return;
    }
    if (nextQuantity !== item.qty) {
      await updateQuantity(nextQuantity);
    }
  };

  return (
    <div className="py-3">
      <div className="flex items-start justify-between gap-1">
        <Title
          type={toggle ? "button" : undefined}
          className={`flex min-w-0 flex-1 items-start justify-between gap-3 text-left ${toggle ? "cursor-pointer rounded-sm focus-visible:outline-primary" : ""}`}
          onClick={toggle ? () => toggle(lineId) : undefined}
          aria-expanded={toggle ? expanded : undefined}
          aria-controls={toggle ? `cart-item-details-${lineId}` : undefined}
        >
          <span className="min-w-0">
            <span className="flex items-center gap-2">
              <span className="block line-clamp-2 text-sm font-semibold text-on-surface">
                {item.item_name}
              </span>
              {item.is_free_item ? (
                <span className="rounded-full bg-primary-container px-2 py-0.5 text-[10px] font-semibold uppercase text-on-primary-container">
                  Free item
                </span>
              ) : null}
              {item.is_product_bundle ? (
                <span className="rounded-full bg-secondary-container px-2 py-0.5 text-[10px] font-semibold uppercase text-on-secondary-container">
                  Bundle
                </span>
              ) : null}
              {item.is_qsr ? (
                <span
                  title="Made to order from recipe ingredients"
                  className="rounded-full bg-primary-container px-2 py-0.5 text-[10px] font-semibold text-on-primary-container"
                >
                  QSR
                </span>
              ) : null}
            </span>
            <span className="block truncate text-xs text-on-surface-variant">
              {item.item_code}
            </span>
          </span>
          {toggle && (
            <ChevronDown
              className={`mt-1 size-4 shrink-0 text-on-surface-variant transition-transform ${
                expanded ? "rotate-180" : ""
              }`}
            />
          )}
        </Title>
        <button
          type="button"
          className="flex size-11 shrink-0 items-center justify-center rounded-lg text-error hover:bg-error-container disabled:opacity-50"
          disabled={itemDisabled}
          onClick={() => onRemove(lineId)}
          aria-label={`Remove ${item.item_name}`}
        >
          <Trash2 className="size-4" />
        </button>
      </div>
      <div className="mt-2 flex flex-wrap items-center gap-x-1 gap-y-2 min-[600px]:gap-x-2">
        <div className="contents min-[600px]:flex min-[600px]:min-w-min min-[600px]:flex-1 min-[600px]:flex-wrap min-[600px]:items-center min-[600px]:gap-2">
        <div className="flex shrink-0 items-center overflow-hidden rounded-md border border-outline-variant bg-surface">
          <button
            type="button"
            disabled={itemDisabled || quantityLocked || item.qty <= 1}
            className="flex h-11 w-8 min-[600px]:w-11 items-center justify-center hover:bg-surface-container-low disabled:opacity-50"
            onClick={() => {
              setQuantity(String(item.qty - 1), item.qty - 1);
              void updateQuantity(item.qty - 1);
            }}
            aria-label={`Decrease ${item.item_name}`}
          >
            <Minus className="size-4" />
          </button>
          <input
            data-sale-qty
            aria-keyshortcuts={lastAdded && !quantityLocked && !itemDisabled ? "F4" : undefined}
            title={lastAdded && !quantityLocked && !itemDisabled ? "F4: Edit quantity · Enter: Apply · Esc: Cancel" : undefined}
            aria-label={`${item.item_name} quantity`}
            aria-invalid={quantityErrorId ? true : undefined}
            aria-describedby={quantityErrorId}
            className="h-11 w-9 appearance-none tabular-nums border-x border-outline-variant bg-surface px-1 text-center text-sm font-semibold outline-none focus:border-primary [appearance:textfield] [&::-webkit-inner-spin-button]:appearance-none [&::-webkit-outer-spin-button]:appearance-none"
            style={{ width: `${Math.max(3.5, Math.min(10, quantity.length + 2))}ch`, ...(quantityErrorId ? {borderColor:"var(--color-error)"} : {}) }}
            disabled={itemDisabled || quantityLocked}
            inputMode="decimal"
            min="0.000001"
            step="any"
            type="number"
            value={quantity}
            onChange={(event) => setQuantity(event.target.value)}
            onBlur={() => {
              if (!cancelBlur.current) void commitQuantity();
              cancelBlur.current = false;
            }}
            onKeyDown={(event) => {
              if (event.key === "Enter") event.currentTarget.blur();
              if (event.key === "Escape") {
                event.preventDefault();
                cancelBlur.current = true;
                setQuantity(String(item.qty));
                event.currentTarget.blur();
              }
            }}
          />
          <button
            type="button"
            disabled={itemDisabled || quantityLocked}
            className="flex h-11 w-8 min-[600px]:w-11 items-center justify-center hover:bg-surface-container-low disabled:opacity-50"
            onClick={() => {
              setQuantity(String(item.qty + 1), item.qty + 1);
              void updateQuantity(item.qty + 1);
            }}
            aria-label={`Increase ${item.item_name}`}
          >
            <Plus className="size-4" />
          </button>
        </div>
        {unitPicker || (
          <span data-sale-unit={!itemDisabled && lastAdded ? true : undefined} tabIndex={-1} className="group inline-flex h-11 min-[600px]:min-w-24 items-center rounded-lg px-2 text-sm min-[600px]:text-base font-medium text-on-surface-variant focus:outline-primary">
            <span className="mr-1 hidden text-xs group-focus:inline">Only sold in</span>
            <span className="sr-only">Selling unit: </span>
            <span className="truncate">{item.uom || item.stock_uom || item.uoms?.[0]?.uom || "—"}</span>
          </span>
        )}
        </div>
        {financials !== undefined ? financials : <div className="ml-auto shrink-0 text-right tabular-nums">
          <p className="text-xs text-on-surface-variant">
            {item.qty} × {formatCurrency(item.rate, currency)}
          </p>
          <p className="text-sm font-semibold text-on-surface">
            {formatCurrency(item.amount, currency)}
          </p>
        </div>}
      </div>
      {quantityError ? (
        <p
          role="alert"
          className="mt-2 flex items-start gap-1.5 rounded-md bg-error-container px-2.5 py-2 text-xs font-medium text-on-error-container"
        >
          <AlertCircle className="mt-0.5 size-3.5 shrink-0" />
          <span>{quantityError}</span>
        </p>
      ) : null}
    </div>
  );
}
