import { Camera, Grid2X2, List } from "lucide-react";
import { useHardwareScanner } from "../hooks/useHardwareScanner";

export type CatalogueView = "grid" | "list";

type ItemSearchProps = {
  shortcuts?: boolean;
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
  shortcuts,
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
    <div className="sticky top-0 z-20 border-b border-outline-variant bg-surface pb-4">
      <div className="flex items-center gap-3">
        <input
          id="item-search"
          aria-keyshortcuts={shortcuts ? "F2" : undefined}
          title={shortcuts ? "F2: Search · ↑/↓: Choose item · Enter: Add · F4: Last quantity" : undefined}
          aria-label={
            scannerEnabled ? "Search or scan barcode" : "Search items"
          }
          className="h-touch flex-1 rounded-md border border-outline-variant bg-surface-container-low px-3 text-sm text-on-surface outline-none focus:border-primary"
          placeholder={
            scannerEnabled
              ? "Search by item name, code, or barcode" + (shortcuts ? " (F2)" : "")
              : "Search by item name or code"
          }
          value={value}
          onChange={(event) => onChange(event.target.value)}
          onKeyDown={(event) => {
            if (scannerEnabled && event.key === "Enter" && !event.repeat && !event.nativeEvent.isComposing && value.trim()) {
              event.preventDefault();
              scan(value);
            }
          }}
        />
        {onViewChange ? (
          <button
            type="button"
            aria-label={
              view === "grid" ? "Switch to list view" : "Switch to grid view"
            }
            title={
              view === "grid" ? "Switch to list view" : "Switch to grid view"
            }
            className="flex h-touch w-10 shrink-0 cursor-pointer items-center justify-center rounded-md border border-outline-variant bg-surface-container-low text-on-surface-variant hover:bg-surface-container"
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
            className="flex h-touch shrink-0 cursor-pointer items-center gap-2 rounded-md border border-outline-variant bg-surface-container-low px-3 text-sm font-medium text-on-surface hover:bg-surface-container"
            onClick={onOpenCamera}
            aria-label="Scan with camera"
          >
            <Camera className="size-4" />{" "}
            <span className="hidden sm:inline">Scan</span>
          </button>
        )}
        {isLoading ? (
          <span className="text-sm text-on-surface-variant">Searching...</span>
        ) : null}
      </div>
    </div>
  );
}
