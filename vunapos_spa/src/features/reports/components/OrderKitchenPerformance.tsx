import { useMemo, useState } from "react";

import {
  formatMinutes,
  formatNumber,
  formatPercent,
  formatReportMoney,
  slaTone,
} from "../reportDefinitions";
import type { OrderKitchenReportDTO, OrderKitchenRowDTO } from "../types";
import { GroupedBarChart, type GroupedSeries } from "./ReportChart";
import { ReportDataTable, type ReportTableColumn } from "./ReportDataTable";
import { ReportKpiCard } from "./ReportKpiCard";

const STAGE_SERIES: GroupedSeries[] = [
  { key: "accept", label: "Accept", colorClass: "bg-sky-500", fill: "#0ea5e9" },
  { key: "queue", label: "Queue", colorClass: "bg-amber-500", fill: "#f59e0b" },
  { key: "cook", label: "Cook", colorClass: "bg-indigo-500", fill: "#6366f1" },
  { key: "serve", label: "Serve", colorClass: "bg-emerald-500", fill: "#10b981" },
];

type OrderKitchenPerformanceProps = {
  report: OrderKitchenReportDTO;
};

export function OrderKitchenPerformance({ report }: OrderKitchenPerformanceProps) {
  const { summary, rows, meta, filters } = report;
  const [selectedGroup, setSelectedGroup] = useState<string | null>(null);

  const rowKey = (row: OrderKitchenRowDTO) =>
    `${row.kitchen_station}::${row.service_type}`;

  const chartData = useMemo(
    () =>
      rows.map((row) => ({
        id: rowKey(row),
        label: `${row.station_label || row.kitchen_station} · ${row.service_type}`,
        values: {
          accept: row.avg_accept_mins,
          queue: row.avg_queue_mins,
          cook: row.avg_cook_mins,
          serve: row.avg_serve_mins,
        },
      })),
    [rows],
  );

  const columns: ReportTableColumn<OrderKitchenRowDTO>[] = useMemo(
    () => [
      {
        key: "station",
        header: "Station / Service",
        sortable: true,
        sortValue: (r) => `${r.station_label || r.kitchen_station} ${r.service_type}`,
        render: (r) => (
          <div>
            <p className="font-medium text-on-surface">
              {r.station_label || r.kitchen_station}
            </p>
            <p className="text-xs text-on-surface-variant">{r.service_type}</p>
          </div>
        ),
      },
      {
        key: "tickets",
        header: "Tickets",
        align: "right",
        sortable: true,
        sortValue: (r) => r.tickets,
        render: (r) => formatNumber(r.tickets),
      },
      {
        key: "items",
        header: "Prepared / Qty",
        align: "right",
        sortable: true,
        sortValue: (r) => r.prepared_items_qty,
        render: (r) =>
          `${formatNumber(r.prepared_items_qty, 1)} / ${formatNumber(r.items_qty, 1)}`,
      },
      {
        key: "avg_accept",
        header: "Avg Accept",
        align: "right",
        sortable: true,
        sortValue: (r) => r.avg_accept_mins,
        render: (r) => formatMinutes(r.avg_accept_mins),
      },
      {
        key: "avg_queue",
        header: "Avg Queue",
        align: "right",
        sortable: true,
        sortValue: (r) => r.avg_queue_mins,
        render: (r) => formatMinutes(r.avg_queue_mins),
      },
      {
        key: "avg_cook",
        header: "Avg Cook",
        align: "right",
        sortable: true,
        sortValue: (r) => r.avg_cook_mins,
        render: (r) => formatMinutes(r.avg_cook_mins),
      },
      {
        key: "avg_serve",
        header: "Avg Serve",
        align: "right",
        sortable: true,
        sortValue: (r) => r.avg_serve_mins,
        render: (r) => formatMinutes(r.avg_serve_mins),
      },
      {
        key: "p90_prep",
        header: "P90 Prep",
        align: "right",
        sortable: true,
        sortValue: (r) => r.p90_prep_mins,
        render: (r) => formatMinutes(r.p90_prep_mins),
      },
      {
        key: "sla",
        header: "SLA Hit",
        align: "right",
        sortable: true,
        sortValue: (r) => r.sla_hit_pct,
        render: (r) => (
          <span
            className={
              slaTone(r.sla_hit_pct) === "positive"
                ? "font-medium text-emerald-700 dark:text-emerald-300"
                : slaTone(r.sla_hit_pct) === "warning"
                  ? "font-medium text-amber-700 dark:text-amber-300"
                  : slaTone(r.sla_hit_pct) === "danger"
                    ? "font-medium text-error"
                    : "text-on-surface-variant"
            }
          >
            {formatPercent(r.sla_hit_pct)}
          </span>
        ),
      },
      {
        key: "visits",
        header: "Visits / Covers",
        align: "right",
        sortable: true,
        sortValue: (r) => r.visits,
        render: (r) => `${formatNumber(r.visits)} / ${formatNumber(r.guest_count)}`,
      },
    ],
    [],
  );

  return (
    <div className="space-y-4">
      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <ReportKpiCard
          label="Total Tickets"
          value={formatNumber(summary.total_tickets)}
          subtitle={`Prepared ${formatNumber(summary.prepared_items_qty, 1)} / ${formatNumber(summary.total_items_qty, 1)} items`}
        />
        <ReportKpiCard
          label={`SLA Compliance (<= ${filters.sla_target_mins ?? 15} min)`}
          value={formatPercent(summary.sla_compliance_pct)}
          subtitle={`Observed sample: ${formatNumber(summary.sla_sample_count)} tickets`}
          tone={slaTone(summary.sla_compliance_pct)}
        />
        <ReportKpiCard
          label="Median / P90 Prep"
          value={`${formatMinutes(summary.median_prep_mins)} / ${formatMinutes(summary.p90_prep_mins)}`}
          subtitle="Excludes unknown durations"
        />
        <ReportKpiCard
          label="Visits / Covers"
          value={`${formatNumber(summary.total_visits)} / ${formatNumber(summary.guest_count)}`}
          subtitle={`Avg visit: ${formatMinutes(summary.avg_visit_mins)}`}
        />
        <ReportKpiCard
          label="Remakes"
          value={formatNumber(summary.remake_count)}
          tone={summary.remake_count > 0 ? "warning" : "neutral"}
        />
        <ReportKpiCard
          label="Cancelled Tickets"
          value={formatNumber(summary.cancelled_count)}
          tone={summary.cancelled_count > 0 ? "warning" : "neutral"}
        />
        <ReportKpiCard
          label="Production Errors"
          value={formatNumber(summary.prod_error_count)}
          subtitle={`Billed at checkout: ${formatNumber(summary.billed_at_checkout_count)}`}
          tone={summary.prod_error_count > 0 ? "danger" : "neutral"}
        />
        <ReportKpiCard
          label="Waste Cost"
          value={formatReportMoney(
            summary.waste_cost_amount,
            meta.currency,
            meta.currency_precision,
          )}
          subtitle={
            summary.waste_cost_amount === null
              ? "Journal Entry access restricted or unavailable"
              : "Deduplicated posted journals"
          }
        />
      </div>

      <GroupedBarChart
        title="Stage Averages by Station and Service Type"
        subtitle="Independent stage averages (nonadditive). Each stage uses its own observed transition sample; do not sum stages into total prep time."
        data={chartData}
        series={STAGE_SERIES}
        unit=" min"
        selectedId={selectedGroup}
        onSelectGroup={(id) =>
          setSelectedGroup((prev) => (prev === id ? null : id))
        }
      />

      <ReportDataTable
        columns={columns}
        rows={rows}
        getRowKey={(row) => rowKey(row)}
        defaultSortKey="tickets"
        highlightedKey={selectedGroup}
        emptyMessage="No kitchen tickets matched the applied filters."
        renderDetails={(row) => (
          <div className="grid gap-3 text-xs sm:grid-cols-2 lg:grid-cols-4">
            <StageBreakdown
              label="Accept (Sent -> Accepted)"
              avg={row.avg_accept_mins}
              median={row.median_accept_mins}
              p90={row.p90_accept_mins}
            />
            <StageBreakdown
              label="Queue (Accepted -> Preparing)"
              avg={row.avg_queue_mins}
              median={row.median_queue_mins}
              p90={row.p90_queue_mins}
            />
            <StageBreakdown
              label="Cook (Preparing -> Ready)"
              avg={row.avg_cook_mins}
              median={row.median_cook_mins}
              p90={row.p90_cook_mins}
            />
            <StageBreakdown
              label="Serve (Ready -> Served)"
              avg={row.avg_serve_mins}
              median={row.median_serve_mins}
              p90={row.p90_serve_mins}
            />
            <div className="sm:col-span-2 lg:col-span-4 flex flex-wrap gap-4 border-t border-outline-variant pt-2 text-on-surface-variant">
              <span>Station ID: {row.kitchen_station}</span>
              <span>Remakes: {formatNumber(row.remakes)}</span>
              <span>Errors: {formatNumber(row.errors)}</span>
              <span>Avg Visit: {formatMinutes(row.avg_visit_mins)}</span>
              <span>
                Note: Visits are unique within each group; groups may share visits.
              </span>
            </div>
          </div>
        )}
      />
    </div>
  );
}

function StageBreakdown({
  label,
  avg,
  median,
  p90,
}: {
  label: string;
  avg: number | null;
  median: number | null;
  p90: number | null;
}) {
  return (
    <div className="rounded-md border border-outline-variant bg-surface-container-low p-2.5">
      <p className="font-medium text-on-surface">{label}</p>
      <dl className="mt-1.5 space-y-0.5 text-on-surface-variant">
        <div className="flex justify-between">
          <dt>Average</dt>
          <dd className="tabular-nums text-on-surface">{formatMinutes(avg)}</dd>
        </div>
        <div className="flex justify-between">
          <dt>Median</dt>
          <dd className="tabular-nums text-on-surface">{formatMinutes(median)}</dd>
        </div>
        <div className="flex justify-between">
          <dt>P90</dt>
          <dd className="tabular-nums text-on-surface">{formatMinutes(p90)}</dd>
        </div>
      </dl>
    </div>
  );
}
