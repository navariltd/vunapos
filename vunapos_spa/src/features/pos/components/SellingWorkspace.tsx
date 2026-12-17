import { useEffect, useRef, useState, type ReactNode } from "react";
import { flushSync } from "react-dom";
import { bindSellingShortcuts } from "../sellingShortcuts";
import { UnitShortcutContext } from "../unitShortcutContext";
import { ShoppingCart, X } from "lucide-react";
import type { ItemDTO } from "../types";
import { ItemGrid } from "./ItemGrid";
import { ItemSearch, type CatalogueView } from "./ItemSearch";
import type { ItemGroupFilter } from "./ItemGroupSelector";

type Props = {
  itemGroupFilter?: ItemGroupFilter;
  className?: string;
  shortcutsEnabled?: boolean;
  checkoutShortcut?: boolean;
  shortcutActions?: [string, string][];
  revealCart?: () => void;
  items?: ItemDTO[];
  isLoading?: boolean;
  scannerEnabled?: boolean;
  currency?: string;
  hideImages?: boolean;
  hidePricing?: boolean;
  ignoreStock?: boolean;
  pendingItemCode?: string | null;
  query: string;
  onQueryChange: (value: string) => void;
  view: CatalogueView;
  onViewChange?: (view: CatalogueView) => void;
  onScan?: (value: string) => void;
  onOpenCamera?: () => void;
  onAddItem?: (item: ItemDTO) => void;
  categories?: ReactNode;
  catalogueFooter?: ReactNode;
  children?: ReactNode;
  mobileCart?: ReactNode;
  cartQuantity?: number;
  cartButtonClassName?: string;
  mobileCartOpen?: boolean;
  onMobileCartOpenChange?: (open: boolean) => void;
};

/** The main selling surface shared by retail and restaurant workflows. */
export function SellingWorkspace(props: Props) {
  const [localCartOpen, setLocalCartOpen] = useState(false);
  const cartOpen = props.mobileCartOpen ?? localCartOpen;
  const setCartOpen = props.onMobileCartOpenChange || setLocalCartOpen;
  const root = useRef<HTMLDivElement>(null);
  const { shortcutsEnabled, revealCart } = props;
  useEffect(() => {
    if (!root.current || shortcutsEnabled === false || cartOpen) return;
    return bindSellingShortcuts(root.current, () =>
      flushSync(() => revealCart ? revealCart() : setCartOpen(true)));
  }, [shortcutsEnabled, revealCart, cartOpen, setCartOpen]);
  return (
    <UnitShortcutContext.Provider value={props.shortcutsEnabled === false ? "Disabled" : "F6"}>
      <div
        ref={root}
        className={`${props.className ?? ""} grid min-h-0 flex-1 overflow-hidden border-t border-outline-variant bg-background ${props.children ? "pb-[68px] md:pb-0 xl:grid-cols-[minmax(0,3fr)_minmax(0,2fr)]" : ""}`}
      >
        <section className="flex min-w-0 min-h-0 flex-col px-4 pt-0 min-[600px]:pt-4">
          <ItemSearch
            itemGroupFilter={props.itemGroupFilter}
            shortcuts={props.shortcutsEnabled !== false}
            checkoutShortcut={props.checkoutShortcut}
            shortcutActions={props.shortcutActions}
            scannerEnabled={props.scannerEnabled}
            value={props.query}
            onChange={props.onQueryChange}
            isLoading={props.isLoading}
            view={props.view}
            onViewChange={props.onViewChange}
            onScan={props.onScan}
            onOpenCamera={props.onOpenCamera}
          />
          {props.categories}
          <div
            data-pos-scroll
            className="mt-3 min-h-0 flex-1 overflow-y-auto pb-20 xl:pb-4"
          >
            <ItemGrid
              besideCart={Boolean(props.children)}
              items={props.items}
              isLoading={props.isLoading}
              currency={props.currency}
              hideImages={props.hideImages}
              hidePricing={props.hidePricing}
              ignoreStock={props.ignoreStock}
              pendingItemCode={props.pendingItemCode}
              onAddItem={props.onAddItem}
              view={props.view}
            />
            {props.catalogueFooter}
          </div>
        </section>
        {props.children}
      </div>
      {props.mobileCart ? (
        <>
          <button
            type="button"
            aria-label="Open cart"
            className={`fixed bottom-20 right-4 z-30 flex h-14 w-14 items-center justify-center rounded-full bg-primary text-on-primary shadow-md xl:hidden ${props.cartButtonClassName ?? ""}`}
            onClick={() => setCartOpen(true)}
          >
            <ShoppingCart className="size-6" />
            {props.cartQuantity ? (
              <span className="absolute -right-1 -top-1 rounded-full bg-error px-2 text-xs text-on-error">
                {props.cartQuantity}
              </span>
            ) : null}
          </button>
          {cartOpen ? (
            <div
              className="fixed inset-0 z-50 bg-black/40 xl:hidden"
              role="presentation"
              onClick={() => setCartOpen(false)}
            >
              <section
                role="dialog"
                aria-modal="true"
                aria-label="Cart"
                className="absolute inset-y-0 right-0 flex w-full max-w-lg flex-col bg-surface"
                onClick={(e) => e.stopPropagation()}
              >
                <header className="flex justify-between border-b border-outline-variant p-4">
                  <strong>Cart</strong>
                  <button
                    type="button"
                    aria-label="Close cart"
                    onClick={() => setCartOpen(false)}
                  >
                    <X className="size-5" />
                  </button>
                </header>
                {props.mobileCart}
              </section>
            </div>
          ) : null}
        </>
      ) : null}
    </UnitShortcutContext.Provider>
  );
}
