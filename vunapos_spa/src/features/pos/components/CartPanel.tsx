import { useEffect, useState, type ReactNode } from "react";
import { Pause, ShoppingCart, Trash2 } from "lucide-react";

import { Button } from "../../../components/ui/Button";
import { cn } from "../../../lib/cn";
import { getActiveCustomer, getCartLineId, useCartStore } from "../stores/cartStore";
import type {
  BatchAllocationDTO,
  CustomerDTO,
  CustomerLoyaltyDTO,
  CustomerAddressDTO,
  ItemBatchesDTO,
  PricingOverrideDTO,
  SerialAllocationDTO,
  InvoiceDTO,
} from "../types";
import { formatCurrency, getInvoiceTotal } from "../utils";
import { CartItemRow } from "./CartItemRow";
import { CustomerSelector } from "./CustomerSelector";
import { CustomerLoyaltyCard } from "./CustomerLoyaltyCard";
import { CartHeader } from "./CartHeader";

type CartPanelProps = {
  showHeader?: boolean;
  lastAddedLine?: string;
  presentation?: {
    invoice: InvoiceDTO;
    customer: CustomerDTO | null;
    isMutating: boolean;
  };
  beforeCustomer?: ReactNode;
  afterItems?: ReactNode;
  renderItemFooter?: (rowName: string) => ReactNode;
  customerDisabled?: boolean;
  primaryActionLabel?: string;
  hideHold?: boolean;
  totalsNote?: string;
  estimated?: boolean;
  allowCustomerCreation?: boolean;
  allowPriceListSwitching?: boolean;
  allowedPriceLists?: Array<{ name: string; currency?: string }>;
  allowDiscountChange?: boolean;
  allowRateChange?: boolean;
  showPricingDetails?: boolean;
  className?: string;
  currency?: string;
  customerLoyalty?: CustomerLoyaltyDTO | null;
  customerLoyaltyError?: string | null;
  isCustomerLoyaltyLoading?: boolean;
  customerAddresses?: CustomerAddressDTO[];
  showShippingAddress?: boolean;
  customerAddressesLoading?: boolean;
  shippingAddressName?: string;
  onSelectShippingAddress: (addressName: string) => void;
  defaultPriceList?: string;
  onCheckout: () => void;
  onClearCustomer: () => void;
  onClearCart: () => void;
  onHold: () => void;
  onLoadBatches: (
    itemCode: string,
    warehouse: string,
    isOnline: boolean
  ) => Promise<ItemBatchesDTO>;
  onRemoveItem: (rowName: string) => void;
  onSelectCustomer: (customer: CustomerDTO) => void;
  onSelectPriceList: (priceList?: string) => void;
  onUpdateQty: (rowName: string, qty: number) => Promise<void>;
  onUpdatePricing: (
    rowName: string,
    pricingOverride?: PricingOverrideDTO
  ) => Promise<void>;
  onUpdateNote: (rowName: string, note: string) => Promise<void>;
  onUpdateBatchAllocations: (
    rowName: string,
    allocations: BatchAllocationDTO[]
  ) => Promise<void>;
  onUpdateUom: (
    rowName: string,
    uom: string,
    conversionFactor: number
  ) => Promise<void>;
  onDuplicateItem?: (
    lineId: string,
  ) => Promise<void>;
  onUpdateSerialAllocations: (
    rowName: string,
    allocations: SerialAllocationDTO[]
  ) => Promise<void>;
  isOnline: boolean;
  posProfile?: string;
  warehouse?: string;
  selectedPriceList?: string;
};

export function CartPanel({
  showHeader = true,
  lastAddedLine,
  renderItemFooter,
  presentation,
  beforeCustomer,
  afterItems,
  customerDisabled,
  primaryActionLabel,
  hideHold,
  totalsNote,
  estimated,
  allowDiscountChange,
  allowCustomerCreation,
  allowRateChange,
  showPricingDetails = true,
  allowPriceListSwitching,
  allowedPriceLists = [],
  className,
  currency,
  customerLoyalty,
  customerLoyaltyError,
  isCustomerLoyaltyLoading,
  customerAddresses = [],
  showShippingAddress,
  customerAddressesLoading = false,
  shippingAddressName = "",
  onSelectShippingAddress,
  defaultPriceList,
  onCheckout,
  onClearCustomer,
  onClearCart,
  onHold,
  onLoadBatches,
  onRemoveItem,
  onSelectCustomer,
  onSelectPriceList,
  onUpdateQty,
  onUpdatePricing,
  onUpdateNote,
  onUpdateBatchAllocations,
  onUpdateUom,
  onDuplicateItem,
  onUpdateSerialAllocations,
  isOnline,
  posProfile,
  warehouse,
  selectedPriceList,
}: CartPanelProps) {
  const storedInvoice = useCartStore((s) => s.invoice);
  const storedMutating = useCartStore((s) => s.isMutating);
  const storedCustomer = useCartStore(getActiveCustomer);
  const invoice = presentation ? presentation.invoice : storedInvoice;
  const isMutating = presentation ? presentation.isMutating : storedMutating;
  const selectedCustomer = presentation
    ? presentation.customer
    : storedCustomer;
  const items = invoice?.items || [];
  const total = getInvoiceTotal(invoice);
  const taxes = invoice?.taxes || [];
  const [expandedRow, setExpandedRow] = useState<string | null>(null);

  useEffect(() => {
    if (!expandedRow) return;

    const collapseOnOutsideClick = (event: PointerEvent) => {
      const target = event.target;
      const row = target instanceof Element
        ? target.closest<HTMLElement>("[data-cart-row-id]")
        : null;
      if (row?.dataset.cartRowId !== expandedRow) setExpandedRow(null);
    };

    document.addEventListener("pointerdown", collapseOnOutsideClick);
    return () => document.removeEventListener("pointerdown", collapseOnOutsideClick);
  }, [expandedRow]);

  return (
    <aside
      className={cn(
        "flex min-h-0 flex-col border-t border-outline-variant bg-surface p-4 xl:border-l xl:border-t-0 [@media(max-height:500px)]:overflow-y-auto",
        className
      )}
    >
      {showHeader && <div className="-mx-4 -mt-4 mb-3"><CartHeader lines={items.length} /></div>}
      <div className="shrink-0">
        {beforeCustomer}
        <div
          className={customerDisabled ? "pointer-events-none opacity-60" : ""}
          aria-disabled={customerDisabled}
          inert={customerDisabled}
        >
          <CustomerSelector
            borderLabel="Customer"
            showIcon
            allowCreate={allowCustomerCreation !== false}
            posProfile={posProfile}
            selectedCustomer={selectedCustomer}
            onClear={onClearCustomer}
            onSelect={onSelectCustomer}
          />
        </div>
        <CustomerLoyaltyCard
          currency={currency}
          data={customerLoyalty}
          error={customerLoyaltyError}
          isLoading={isCustomerLoyaltyLoading}
        />
        {(showShippingAddress ?? (customerAddressesLoading || customerAddresses.length > 0)) ? (
          <label className="relative mt-3 block text-sm font-medium text-on-surface min-[600px]:mt-2">
            <span className="pointer-events-none absolute -top-2 left-3 z-10 max-w-[90%] truncate bg-surface px-1 text-xs font-normal leading-4 text-on-surface-variant min-[600px]:static min-[600px]:bg-transparent min-[600px]:p-0 min-[600px]:text-sm min-[600px]:font-medium min-[600px]:text-on-surface">Shipping address</span>
            <select
              aria-label="Shipping address"
              value={shippingAddressName}
              disabled={customerAddressesLoading}
              onChange={(event) => onSelectShippingAddress(event.target.value)}
              className="h-11 w-full rounded-md border border-outline-variant bg-surface px-3 text-sm outline-none focus:border-primary min-[600px]:mt-1 min-[600px]:h-10"
            >
              <option value="">{customerAddressesLoading ? "Loading addresses…" : customerAddresses.length ? "Select an address" : "No saved addresses"}</option>
              {shippingAddressName && !customerAddresses.some(address => address.name === shippingAddressName) && <option value={shippingAddressName}>{shippingAddressName}</option>}
              {customerAddresses.map((address) => (
                <option key={address.name} value={address.name}>
                  {address.address_title || address.name}
                  {address.city ? ` · ${address.city}` : ""}
                </option>
              ))}
            </select>
          </label>
        ) : null}
        {allowPriceListSwitching && allowedPriceLists.length ? (
          <select
            aria-label="Price list for this sale"
            className="mt-2 h-10 w-full rounded-md border border-outline-variant bg-surface px-3 text-sm text-on-surface outline-none focus:border-primary"
            disabled={isMutating}
            value={selectedPriceList || defaultPriceList || ""}
            onChange={(event) =>
              onSelectPriceList(
                event.target.value === defaultPriceList
                  ? undefined
                  : event.target.value || undefined
              )
            }
          >
            {defaultPriceList ? (
              <option value={defaultPriceList}>
                {defaultPriceList} (Default)
              </option>
            ) : null}
            {allowedPriceLists
              .filter((priceList) => priceList.name !== defaultPriceList)
              .map((priceList) => (
                <option key={priceList.name} value={priceList.name}>
                  {priceList.name}
                </option>
              ))}
          </select>
        ) : null}
      </div>

      <div className="mt-3 min-h-0 flex-1 overflow-y-auto pr-1 [@media(max-height:500px)]:min-h-36 [@media(max-height:500px)]:flex-none [@media(max-height:500px)]:overflow-visible">
        {items?.length ? (
          items?.map((item) => {
            // Keep the React identity stable when the cashier changes UOM. The
            // expanded item details should remain open while its pricing and
            // conversion factor are recalculated.
            const rowIdentity = getCartLineId(item);
            return (
              <div key={rowIdentity} data-cart-row-id={rowIdentity} data-last-added={rowIdentity === lastAddedLine ? true : undefined}>
                <CartItemRow
                  currency={currency}
                  allowDiscountChange={allowDiscountChange}
                  allowRateChange={allowRateChange}
                  showPricingDetails={showPricingDetails}
                  disabled={isMutating}
                  expanded={expandedRow === rowIdentity}
                  lastAdded={lastAddedLine === rowIdentity}
                  isOnline={isOnline}
                  item={item}
                  onLoadBatches={onLoadBatches}
                  onRemove={onRemoveItem}
                  onToggle={() =>
                    setExpandedRow((current) =>
                      current === rowIdentity ? null : rowIdentity,
                    )
                  }
                  onUpdateQty={onUpdateQty}
                  onUpdatePricing={onUpdatePricing}
                  onUpdateNote={onUpdateNote}
                  onUpdateBatchAllocations={onUpdateBatchAllocations}
                  onUpdateUom={onUpdateUom}
                  onDuplicateItem={onDuplicateItem}
                  onUpdateSerialAllocations={onUpdateSerialAllocations}
                  warehouse={warehouse}
                />
                {renderItemFooter?.(item.row_name || "")}
              </div>
            );
          })
        ) : (
          <div className="flex min-h-36 h-full flex-col items-center justify-center px-4 py-6 text-center">
            <ShoppingCart aria-hidden="true" className="mb-3 size-6 text-on-surface-variant" />
            <p className="text-sm font-semibold text-on-surface">Your cart is empty</p>
            <p className="mt-1 text-xs text-on-surface-variant">
              Select a product or scan a barcode to begin.
            </p>
          </div>
        )}
      </div>

      <div className="mt-2 shrink-0 border-t border-outline-variant bg-surface pt-2">
        {afterItems}
        {totalsNote ? (
          <p className="mb-2 text-xs text-on-surface-variant">{totalsNote}</p>
        ) : null}
        <div className="space-y-1 text-xs leading-4 tabular-nums">
          <div className="flex flex-wrap justify-between gap-x-3">
            <span className="text-on-surface-variant">Subtotal</span>
            <span className="text-right text-on-surface-variant">
              {formatCurrency(invoice?.totals?.net_total, currency)}
            </span>
          </div>
          {!estimated ? (
            <div className="flex flex-wrap justify-between gap-x-3">
              <span className="text-on-surface-variant">Taxes</span>
              <span className="text-right text-on-surface-variant">
                {formatCurrency(
                  invoice?.totals?.total_taxes_and_charges ??
                    taxes.reduce(
                      (sum, tax) => sum + Number(tax.tax_amount || 0),
                      0
                    ),
                  currency
                )}
              </span>
            </div>
          ) : null}
          <div className="flex flex-wrap items-baseline justify-between gap-x-2 border-t border-outline-variant pt-1 text-sm leading-6">
            <span className="font-semibold text-on-surface">
              {estimated ? "Estimated total" : "Grand total"}
            </span>
            <span className="text-right text-lg font-semibold leading-6 text-on-surface">
              {formatCurrency(total, currency)}
            </span>
          </div>
        </div>

        <div className="mt-3 grid grid-cols-2 gap-2">
          {!hideHold ? (
            <Button
              variant="outline"
              className="h-12 gap-2 rounded-lg font-semibold"
              disabled={isMutating || !items.length}
              onClick={onHold}
              data-hold-sale
              aria-keyshortcuts="Shift+F8"
            >
              <Pause className="size-4" />
              Hold
              <kbd className="hidden text-xs opacity-75 xl:inline">Shift+F8</kbd>
            </Button>
          ) : null}
          <Button
            variant="dangerOutline"
            className="h-12 gap-2 rounded-lg font-semibold"
            disabled={isMutating || !items.length}
            onClick={onClearCart}
            data-clear-cart
            aria-keyshortcuts="Shift+Delete"
          >
            <Trash2 className="size-4" />
            Clear Cart
            <kbd className="hidden text-xs opacity-75 xl:inline">Shift+Del</kbd>
          </Button>
          <div className="col-span-2">
            <Button
              className="h-12 w-full rounded-lg font-semibold"
              data-review-checkout={presentation ? undefined : true}
              aria-keyshortcuts={presentation ? undefined : "F8"}
              disabled={
                isMutating || !items?.length || invoice?.docstatus !== 0
              }
              onClick={onCheckout}
            >
              {primaryActionLabel ||
                (invoice?.is_local ? "Checkout" : "Continue Checkout")}
              {!presentation && <kbd className="ml-2 hidden text-xs opacity-75 xl:inline">F8</kbd>}
            </Button>
          </div>
        </div>
      </div>
    </aside>
  );
}
