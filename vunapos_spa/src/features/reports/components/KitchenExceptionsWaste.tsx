import { useMemo, useState } from "react";

import {
  exceptionCategory,
  formatNumber,
  formatReportMoney,
  formatTimestamp,
} from "../reportDefinitions";
import type {
  KitchenExceptionRowDTO,
  KitchenExceptionsReportDTO,
} from "../types";
import { HorizontalBarChart } from "./ReportChart";
import { ReportDataTable, type ReportTableColumn } from "./ReportDataTable";
import { ReportKpiCard } from "./ReportKpiCard";

const CATEGORY_COLORS: Record<string, string> = {
  Error: "#dc2626",
  Waste: "#d97706",
  Cancellation: "#ea580c",
  "Cancelled Remake": "#b91c1c",
  Remake: "#2563eb",
  Rejection: "#7c3aed",
  "Stop Preparation": "#475569",
};

type KitchenExceptionsWasteProps = {
  report: KitchenExceptionsReportDTO;
};

export function KitchenExceptionsWaste({ report }: KitchenExceptionsWasteProps) {
  const { summary, rows, meta } = report;
  const [selectedCategory, setSelectedCategory] = useState<string | null>(null);

  const categoryCounts = useMemo(() => {
    const counts = new Map<string, number>();
    for (const row of rows) {
      const cat = exceptionCategory(row.kind);
      counts.set(cat, (counts.get(cat) || 0) + 1);
    }
    return Array.from(counts.entries())
      .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
      .map(([cat, count]) => ({
        id: cat,
        label: cat,
        value: count,
        displayValue: `${formatNumber(count)} record${count === 1 ? "" : "s"}`,
        fill: CATEGORY_COLORS[cat] || "#2563eb",
      }));
  }, [rows]);

  const filteredRows = useMemo(() => {
    if (!selectedCategory) return rows;
    return rows.filter((row) => exceptionCategory(row.kind) === selectedCategory);
  }, [rows, selectedCategory]);

  const columns: ReportTableColumn<KitchenExceptionRowDTO>[] = useMemo(
    () => [
      {
        key: "category",
        header: "Taxonomy / Kind",
        sortable: true,
        sortValue: (r) => `${exceptionCategory(r.kind)} ${r.kind}`,
        render: (r) => (
          <div>
            <p className="font-medium text-on-surface">{exceptionCategory(r.kind)}</p>
            <p className="text-xs text-on-surface-variant">{r.kind}</p>
          </div>
        ),
      },
      {
        key: "ticket",
        header: "Ticket",
        sortable: true,
        sortValue: (r) => r.kitchen_ticket,
        render: (r) => <span className="font-mono text-xs">{r.kitchen_ticket}</span>,
      },
      {
        key: "station",
        header: "Station",
        sortable: true,
        sortValue: (r) => r.kitchen_station || "",
        render: (r) => r.kitchen_station || "N/A",
      },
      {
        key: "outcome",
        header: "Status / Outcome",
        sortable: true,
        sortValue: (r) => r.outcome || r.status || "",
        render: (r) => r.outcome || r.status || "N/A",
      },
      {
        key: "reason",
        header: "Reason / Error",
        sortable: true,
        sortValue: (r) => r.reason || r.remake_reason || r.error_message || "",
        render: (r) => (
          <span className="line-clamp-2 text-xs">
            {r.reason || r.remake_reason || r.error_message || "—"}
          </span>
        ),
      },
      {
        key: "occurred_at",
        header: "Occurred At",
        align: "right",
        sortable: true,
        sortValue: (r) => r.occurred_at || "",
        render: (r) => (
          <span className="text-xs text-on-surface-variant">
            {r.occurred_at ? formatTimestamp(r.occurred_at) : "Ticket-level"}
          </span>
        ),
      },
    ],
    [],
  );

  return (
    <div className="space-y-4">
      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <ReportKpiCard
          label="Remake Tickets"
          value={formatNumber(summary.remake_count)}
          subtitle="Unique remake tickets"
          tone={summary.remake_count > 0 ? "warning" : "neutral"}
        />
        <ReportKpiCard
          label="Cancelled Tickets"
          value={formatNumber(summary.cancelled_count)}
          subtitle="Unique tickets cancelled before cutoff"
          tone={summary.cancelled_count > 0 ? "warning" : "neutral"}
        />
        <ReportKpiCard
          label="Production Errors"
          value={formatNumber(summary.prod_error_count)}
          subtitle="Unsuccessful kitchen action records"
          tone={summary.prod_error_count > 0 ? "danger" : "neutral"}
        />
        <ReportKpiCard
          label="Total Waste Cost"
          value={formatReportMoney(
            summary.waste_cost_amount,
            meta.currency,
            meta.currency_precision,
          )}
          subtitle={
            summary.waste_cost_amount === null
              ? "Journal Entry access restricted or unavailable"
              : "Deduplicated posted waste journals"
          }
        />
      </div>

      <HorizontalBarChart
        title={`Exception Records by Server Taxonomy (${formatNumber(rows.length)} total records)`}
        subtitle="Counts exception records (a ticket and its cancellation action can both appear). KPI cards above count unique tickets and deduplicated waste journals. Click a bar to filter the table."
        items={categoryCounts}
        selectedId={selectedCategory}
        onSelect={(id) =>
          setSelectedCategory((prev) => (prev === id ? null : id))
        }
      />

      {selectedCategory ? (
        <div className="flex items-center justify-between rounded-md border border-outline-variant bg-surface-container-low px-3 py-2 text-xs">
          <span>
            Showing <strong>{formatNumber(filteredRows.length)}</strong> record(s) in{" "}
            <strong>{selectedCategory}</strong>
          </span>
          <button
            type="button"
            onClick={() => setSelectedCategory(null)}
            className="font-medium text-primary hover:underline"
          >
            Clear category filter
          </button>
        </div>
      ) : null}

      <ReportDataTable
        columns={columns}
        rows={filteredRows}
        getRowKey={(row, idx) =>
          `${row.name || "ticket"}::${row.kitchen_ticket}::${row.kind}::${idx}`
        }
        defaultSortKey="occurred_at"
        emptyMessage="No kitchen exceptions or waste records matched the applied filters."
        renderDetails={(row) => (
          <dl className="grid gap-2 text-xs sm:grid-cols-2 lg:grid-cols-3">
            <DetailItem label="Record ID" value={row.name || "Ticket summary row"} />
            <DetailItem label="Kitchen Ticket" value={row.kitchen_ticket} />
            <DetailItem label="Actor" value={row.actor || "N/A"} />
            <DetailItem label="Approved By" value={row.approved_by || "N/A"} />
            <DetailItem label="Remake Of" value={row.remake_of || "N/A"} />
            <DetailItem
              label="Original Disposition"
              value={row.original_disposition || "N/A"}
            />
            <DetailItem label="Error Code" value={row.error_code || "N/A"} />
            <DetailItem label="Error Message" value={row.error_message || "N/A"} />
            <DetailItem
              label="Journal Entry"
              value={row.journal_entry || "N/A"}
            />
          </dl>
        )}
      />
    </div>
  );
}

function DetailItem({ label, value }: { label: string; value: string }) {
  return (
    <div className="rounded border border-outline-variant bg-surface-container-low px-2.5 py-2">
      <dt className="text-[11px] text-on-surface-variant">{label}</dt>
      <dd className="mt-0.5 break-words font-medium text-on-surface">{value}</dd>
    </div>
  );
}
