import { Camera, Grid2X2, List, Search, Loader2 } from "lucide-react";
import { useHardwareScanner } from "../hooks/useHardwareScanner";
import { SellingShortcutHelp } from "./SellingShortcutHelp";
import { ItemGroupSelector, type ItemGroupFilter } from "./ItemGroupSelector";

export type CatalogueView = "grid" | "list";

type ItemSearchProps = {
  itemGroupFilter?: ItemGroupFilter;
  shortcuts?: boolean;
  checkoutShortcut?: boolean;
  shortcutActions?: [string, string][];
  value: string;
  onChange: (value: string) => void;
  onScan?: (barcode: string) => void | Promise<void>;
  onOpenCamera?: () => void;
  isLoading?: boolean;
  scannerEnabled?: boolean;
  view?: CatalogueView;
  onViewChange?: (view: CatalogueView) => void;
};

export function ItemSearch({
  itemGroupFilter,
  shortcuts,
  checkoutShortcut = false,
  shortcutActions,
  isLoading,
  scannerEnabled = true,
  onChange,
  onOpenCamera,
  onScan,
  onViewChange,
  view = "grid",
  value,
}: ItemSearchProps) {
  const scan = useHardwareScanner(
    onScan ?? (() => {}),
    scannerEnabled && !!onScan,
  );
  return (
    <div className="sticky top-0 z-20 shrink-0 border-b border-outline-variant bg-background py-2 min-[600px]:pb-4 min-[600px]:pt-0">
      <div className="flex items-center gap-2 min-[600px]:gap-3">
        <div className="relative min-w-0 flex-1">
        <Search aria-hidden="true" className="pointer-events-none absolute left-3 top-1/2 size-5 -translate-y-1/2 text-on-surface-variant" />
        <input
          id="item-search"
          aria-keyshortcuts={shortcuts ? "F2" : undefined}
          title={shortcuts ? "F2: Search · ↑/↓: Choose item · Enter: Add · F4: Last quantity" : undefined}
          aria-label={
            scannerEnabled ? "Search or scan barcode" : "Search items"
          }
          className={`h-11 w-full rounded-lg border border-outline-variant bg-surface pl-10 pr-3 text-sm text-on-surface outline-none focus:border-primary ${shortcuts ? "xl:pr-12" : ""}`}
          placeholder="Search items"
          value={value}
          onChange={(event) => onChange(event.target.value)}
          onKeyDown={(event) => {
            if (scannerEnabled && event.key === "Enter" && !event.repeat && !event.nativeEvent.isComposing && value.trim()) {
              event.preventDefault();
              scan(value);
            }
          }}
        />
        {shortcuts && <kbd aria-hidden="true" className="pointer-events-none absolute right-3 top-1/2 hidden -translate-y-1/2 rounded border border-outline-variant px-1 text-xs text-on-surface-variant xl:inline">F2</kbd>}
        </div>
        {itemGroupFilter && <ItemGroupSelector {...itemGroupFilter} />}
        {onViewChange ? (
          <button
            type="button"
            aria-label={
              view === "grid" ? "Switch to list view" : "Switch to grid view"
            }
            title={
              view === "grid" ? "Switch to list view" : "Switch to grid view"
            }
            className="hidden size-11 shrink-0 cursor-pointer items-center justify-center rounded-lg border border-outline-variant bg-surface text-on-surface-variant hover:bg-surface-container min-[600px]:flex"
            onClick={() => onViewChange(view === "grid" ? "list" : "grid")}
          >
            {view === "grid" ? (
              <List className="size-4" />
            ) : (
              <Grid2X2 className="size-4" />
            )}
          </button>
        ) : null}
        {onOpenCamera && (
          <button
            type="button"
            className="flex h-11 min-w-11 shrink-0 cursor-pointer items-center justify-center gap-2 rounded-lg border border-outline-variant bg-surface px-3 text-sm font-medium text-on-surface hover:bg-surface-container"
            onClick={onOpenCamera}
            aria-label="Scan with camera"
          >
            <Camera className="size-5" />{" "}
            <span className="hidden sm:inline">Scan</span>
          </button>
        )}
        {shortcuts && <SellingShortcutHelp checkout={checkoutShortcut} actions={shortcutActions} />}
        {isLoading ? (
          <span role="status" className="shrink-0 text-on-surface-variant"><Loader2 aria-hidden="true" className="size-4 animate-spin" /><span className="sr-only">Searching...</span></span>
        ) : null}
      </div>
    </div>
  );
}
