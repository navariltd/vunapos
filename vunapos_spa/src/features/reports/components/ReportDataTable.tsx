import { Fragment, useMemo, useState, type ReactNode } from "react";
import { ArrowDown, ArrowUp, ArrowUpDown, ChevronDown, ChevronRight } from "lucide-react";
import { cn } from "../../../lib/cn";

export type ReportTableColumn<T> = {
  key: string;
  header: string;
  align?: "left" | "right";
  sortable?: boolean;
  sortValue?: (row: T) => string | number | null | undefined;
  render: (row: T) => ReactNode;
};

type ReportDataTableProps<T> = {
  columns: ReportTableColumn<T>[];
  rows: T[];
  getRowKey: (row: T, index: number) => string;
  defaultSortKey?: string;
  defaultSortDir?: "asc" | "desc";
  emptyMessage?: string;
  renderDetails?: (row: T) => ReactNode;
  highlightedKey?: string | null;
};

export function ReportDataTable<T>({
  columns,
  rows,
  getRowKey,
  defaultSortKey,
  defaultSortDir = "desc",
  emptyMessage = "No matching rows for the selected filters.",
  renderDetails,
  highlightedKey,
}: ReportDataTableProps<T>) {
  const [sortKey, setSortKey] = useState<string | null>(defaultSortKey || null);
  const [sortDir, setSortDir] = useState<"asc" | "desc">(defaultSortDir);
  const [expanded, setExpanded] = useState<Record<string, boolean>>({});

  const sortedRows = useMemo(() => {
    if (!sortKey) return rows;
    const col = columns.find((c) => c.key === sortKey);
    if (!col || !col.sortValue) return rows;
    const copy = [...rows];
    copy.sort((a, b) => {
      const av = col.sortValue?.(a);
      const bv = col.sortValue?.(b);
      const aMissing = av === null || av === undefined || av === "";
      const bMissing = bv === null || bv === undefined || bv === "";
      if (aMissing && bMissing) return 0;
      if (aMissing) return 1;
      if (bMissing) return -1;
      const cmp =
        typeof av === "number" && typeof bv === "number"
          ? av - bv
          : String(av).localeCompare(String(bv), undefined, { numeric: true });
      return sortDir === "asc" ? cmp : -cmp;
    });
    return copy;
  }, [columns, rows, sortDir, sortKey]);

  function toggleSort(key: string) {
    if (sortKey === key) {
      setSortDir((prev) => (prev === "asc" ? "desc" : "asc"));
    } else {
      setSortKey(key);
      setSortDir("desc");
    }
  }

  function toggleExpand(rowKey: string) {
    setExpanded((prev) => ({ ...prev, [rowKey]: !prev[rowKey] }));
  }

  if (rows.length === 0) {
    return (
      <div className="rounded-lg border border-outline-variant bg-surface-container-low p-6 text-center text-sm text-on-surface-variant">
        {emptyMessage}
      </div>
    );
  }

  return (
    <div className="overflow-x-auto rounded-lg border border-outline-variant bg-surface-container-low">
      <table className="w-full min-w-[720px] border-collapse text-left text-sm">
        <thead className="border-b border-outline-variant bg-surface text-xs text-on-surface-variant">
          <tr>
            {renderDetails ? <th className="w-9 px-2 py-2.5" aria-label="Details" /> : null}
            {columns.map((col) => {
              const canSort = Boolean(col.sortable && col.sortValue);
              const isSorted = sortKey === col.key;
              return (
                <th
                  key={col.key}
                  className={cn(
                    "px-3 py-2.5 font-medium",
                    col.align === "right" && "text-right",
                  )}
                >
                  {canSort ? (
                    <button
                      type="button"
                      onClick={() => toggleSort(col.key)}
                      className={cn(
                        "inline-flex items-center gap-1 hover:text-on-surface",
                        col.align === "right" && "flex-row-reverse",
                      )}
                    >
                      <span>{col.header}</span>
                      {isSorted ? (
                        sortDir === "asc" ? (
                          <ArrowUp className="size-3.5" />
                        ) : (
                          <ArrowDown className="size-3.5" />
                        )
                      ) : (
                        <ArrowUpDown className="size-3.5 opacity-50" />
                      )}
                    </button>
                  ) : (
                    col.header
                  )}
                </th>
              );
            })}
          </tr>
        </thead>
        <tbody>
          {sortedRows.map((row, index) => {
            const key = getRowKey(row, index);
            const isOpen = Boolean(expanded[key]);
            const isHighlighted = highlightedKey === key;
            return (
              <Fragment key={key}>
                <tr
                  className={cn(
                    "border-b border-outline-variant last:border-b-0 hover:bg-surface-container-high/50",
                    isHighlighted && "bg-primary/5",
                  )}
                >
                  {renderDetails ? (
                    <td className="px-2 py-2.5 align-middle">
                      <button
                        type="button"
                        aria-expanded={isOpen}
                        aria-label={isOpen ? "Collapse details" : "Expand details"}
                        onClick={() => toggleExpand(key)}
                        className="inline-flex size-7 items-center justify-center rounded text-on-surface-variant hover:bg-surface-container-high hover:text-on-surface"
                      >
                        {isOpen ? (
                          <ChevronDown className="size-4" />
                        ) : (
                          <ChevronRight className="size-4" />
                        )}
                      </button>
                    </td>
                  ) : null}
                  {columns.map((col) => (
                    <td
                      key={col.key}
                      className={cn(
                        "px-3 py-2.5 align-middle",
                        col.align === "right" && "text-right tabular-nums",
                      )}
                    >
                      {col.render(row)}
                    </td>
                  ))}
                </tr>
                {renderDetails && isOpen ? (
                  <tr className="border-b border-outline-variant bg-surface/70">
                    <td colSpan={columns.length + 1} className="px-4 py-3">
                      {renderDetails(row)}
                    </td>
                  </tr>
                ) : null}
              </Fragment>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}
