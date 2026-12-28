import { EmptyState } from "../../../components/ui/EmptyState";
import type { ItemDTO } from "../types";
import { ItemCard } from "./ItemCard";
import { ItemListRow } from "./ItemListRow";
import type { CatalogueView } from "./ItemSearch";

type ItemGridProps = {
  besideCart?: boolean;
  hidePricing?: boolean;
  currency?: string;
  hideImages?: boolean;
  ignoreStock?: boolean;
  isLoading?: boolean;
  items?: ItemDTO[];
  pendingItemCode?: string | null;
  onAddItem?: (item: ItemDTO) => void;
  view?: CatalogueView;
};

export function ItemGrid({
  besideCart = false,
  hidePricing,
  currency,
  hideImages,
  ignoreStock,
  isLoading,
  items,
  pendingItemCode,
  onAddItem,
  view = "grid",
}: ItemGridProps) {
  if (isLoading && items?.length === 0) {
    return (
      <EmptyState
        title="Loading items"
        description="Fetching items from ERPNext."
      />
    );
  }

  if (!isLoading && items?.length === 0) {
    return (
      <EmptyState
        title="No items found"
        description="Try another item name, code, or barcode."
      />
    );
  }

  return !onAddItem || hideImages || view === "list" ? (
    <div>
      {items?.map((item) => (
        <ItemListRow
          hidePricing={hidePricing}
          key={item.catalogue_key || item.item_code}
          currency={currency}
          disabled={pendingItemCode === item.item_code}
          ignoreStock={ignoreStock}
          pending={pendingItemCode === item.item_code}
          item={item}
          onAdd={onAddItem}
        />
      ))}
    </div>
  ) : (
    <div className={`grid grid-cols-2 gap-3 md:grid-cols-3 ${besideCart ? "" : "2xl:grid-cols-4"}`}>
      {items?.map((item) => (
        <ItemCard
          hidePricing={hidePricing}
          key={item.catalogue_key || item.item_code}
          currency={currency}
          disabled={pendingItemCode === item.item_code}
          ignoreStock={ignoreStock}
          pending={pendingItemCode === item.item_code}
          item={item}
          onAdd={onAddItem}
        />
      ))}
    </div>
  );
}
