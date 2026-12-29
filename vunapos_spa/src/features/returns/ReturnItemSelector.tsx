import { useState } from "react";
import { StockItemWorkspace } from "../stock/StockItemWorkspace";
import { CartLineSummary } from "../pos/components/CartLineSummary";
import { useUiFeedbackStore } from "../pos/stores/uiFeedbackStore";
import type { Item } from "./ReturnRequests";
import { returnSelectionIssue } from "./selection";

/** Source-bound selection; only Confirm commits to the parent request editor. */
export function ReturnItemSelector({
  items,
  quantities,
  serialNumbers,
  source,
  disabled,
  onCancel,
  onConfirm,
}: {
  items: Item[];
  quantities: string[];
  serialNumbers: string[];
  source: string;
  disabled: boolean;
  onCancel: () => void;
  onConfirm: (qty: string[], serials: string[]) => void;
}) {
  const [qty, setQty] = useState(() => [...quantities]);
  const [serials, setSerials] = useState(() => [...serialNumbers]);
  const [query, setQuery] = useState("");
  const [expanded, setExpanded] = useState<number | null>(null);
  const [error, setError] = useState("");
  const toast = useUiFeedbackStore((state) => state.showToast);
  function update(index: number, value: number) {
    if (disabled) return;
    if (
      !Number.isFinite(value) ||
      value < 0 ||
      value > items[index].requested_return_qty
    ) {
      toast({
        type: "error",
        message: `Only ${items[index].requested_return_qty} ${items[index].uom} can be returned for ${items[index].item_name}.`,
      });
      return;
    }
    setQty((current) =>
      current.map((old, i) => (i === index ? String(value) : old)),
    );
    setError("");
  }
  function add(index: number) {
    update(
      index,
      Number(qty[index] || 0) + Math.min(1, items[index].requested_return_qty),
    );
  }
  return (
    <StockItemWorkspace
      title="Items to return"
      warehouse={source}
      loading={false}
      query={query}
      onQuery={setQuery}
      disabled={disabled}
      count={qty.filter((value) => Number(value) > 0).length}
      error={error}
      items={items.flatMap((item, i) =>
        [
          item.item_code,
          item.item_name,
          item.batch_no,
          item.source_document,
        ].some((value) => value?.toLowerCase().includes(query.toLowerCase()))
          ? [
              {
                catalogue_key: String(i),
                item_code: item.item_code,
                item_name: `${item.item_name}${
                  item.batch_no ? ` · ${item.batch_no}` : ""
                }${
                  items.filter((row) => row.item_code === item.item_code)
                    .length > 1
                    ? ` · Line ${i + 1}`
                    : ""
                }`,
                stock_uom: item.uom,
                actual_qty: item.requested_return_qty,
                is_stock_item: true,
                stock_info_disabled: true,
              },
            ]
          : [],
      )}
      onAdd={(item) => add(Number(item.catalogue_key))}
      onScan={async (code) => {
        if (disabled) return;
        const matches = items.flatMap((item, index) =>
          item.item_code === code || item.serial_no?.split(/\s+/).includes(code)
            ? [index]
            : [],
        );
        if (matches.length !== 1) {
          setError(
            matches.length
              ? "Multiple source lines match. Select the intended line."
              : "No eligible item matches this code or serial.",
          );
          return;
        }
        add(matches[0]);
      }}
      onCancel={onCancel}
      onConfirm={() => {
        const issue = returnSelectionIssue(items, qty, serials);
        if (issue) {
          setError(issue);
          return;
        }
        onConfirm([...qty], [...serials]);
      }}
    >
      {items.map((item, i) =>
        Number(qty[i]) > 0 ? (
          <div key={i} className="border-b border-outline-variant">
            <CartLineSummary
              lineId={`return-${i}`}
              item={{
                row_name: String(i),
                item_code: item.item_code,
                item_name: item.item_name,
                qty: Number(qty[i]),
                uom: item.uom,
                rate: 0,
                amount: 0,
              }}
              disabled={disabled}
              financials={
                <span className="ml-auto text-xs text-on-surface-variant">
                  Available {item.requested_return_qty} {item.uom}
                </span>
              }
              unitPicker={
                <span className="text-sm text-on-surface-variant">
                  {item.uom}
                </span>
              }
              expanded={expanded === i}
              onToggle={() => setExpanded(expanded === i ? null : i)}
              onUpdateQty={async (_id, value) => update(i, value)}
              onRemove={() => update(i, 0)}
            />
            {expanded === i && (
              <div
                id={`cart-item-details-return-${i}`}
                className="space-y-2 pb-3 text-sm"
              >
                <p className="text-on-surface-variant">
                  {item.source_document}
                  {item.batch_no ? ` · Batch ${item.batch_no}` : ""}
                </p>
                {item.serial_no && (
                  <label className="block">
                    Serial numbers
                    <textarea
                      aria-label={`Serial numbers for ${item.item_name}`}
                      value={serials[i]}
                      disabled={disabled}
                      onChange={(event) =>
                        setSerials((current) =>
                          current.map((old, j) =>
                            j === i ? event.target.value : old,
                          ),
                        )
                      }
                      className="mt-1 w-full rounded-md border border-outline-variant bg-surface p-2"
                    />
                  </label>
                )}
              </div>
            )}
          </div>
        ) : null,
      )}
    </StockItemWorkspace>
  );
}
