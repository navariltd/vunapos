import { useMemo, useState } from "react";
import { FileText } from "lucide-react";

import { Button } from "../../../components/ui/Button";
import {
  formatMinutes,
  formatNumber,
  formatReportMoney,
  formatTimestamp,
  varianceTone,
} from "../reportDefinitions";
import type { ShiftSummaryReportDTO, ShiftSummaryRowDTO } from "../types";
import { HorizontalBarChart } from "./ReportChart";
import { ReportDataTable, type ReportTableColumn } from "./ReportDataTable";
import { ReportKpiCard } from "./ReportKpiCard";

type RestaurantShiftSummaryProps = {
  report: ShiftSummaryReportDTO;
  onOpenShiftSlip?: (posClosingEntry: string) => void;
};

function rowVariance(row: ShiftSummaryRowDTO): number | null {
  if (!row.payment_reconciliation.length) return null;
  let total = 0;
  for (const p of row.payment_reconciliation) {
    if (p.diff === null || p.diff === undefined) return null;
    total += p.diff;
  }
  return total;
}

function rowShortages(row: ShiftSummaryRowDTO): number {
  return row.payment_reconciliation.reduce(
    (sum, p) => sum + (typeof p.diff === "number" && p.diff < 0 ? -p.diff : 0),
    0,
  );
}

function rowOverages(row: ShiftSummaryRowDTO): number {
  return row.payment_reconciliation.reduce(
    (sum, p) => sum + (typeof p.diff === "number" && p.diff > 0 ? p.diff : 0),
    0,
  );
}

export function RestaurantShiftSummary({
  report,
  onOpenShiftSlip,
}: RestaurantShiftSummaryProps) {
  const { summary, rows, meta } = report;
  const [selectedRowKey, setSelectedRowKey] = useState<string | null>(null);

  const getKey = (r: ShiftSummaryRowDTO, idx: number) =>
    `${r.user}::${r.role}::${r.pos_opening_entry || r.shift_start || idx}`;

  const chartItems = useMemo(() => {
    const withSales = rows.filter(
      (r) => typeof r.net_sales === "number" && Number.isFinite(r.net_sales),
    );
    if (withSales.length > 0) {
      return withSales.map((r, idx) => ({
        id: getKey(r, idx),
        label: `${r.display_name} (${r.role})`,
        value: r.net_sales ?? 0,
        displayValue: formatReportMoney(
          r.net_sales,
          meta.currency,
          meta.currency_precision,
        ),
        secondary: `${formatNumber(r.sessions_handled)} sessions · ${formatNumber(r.guest_covers)} covers`,
        fill: r.role === "Cashier" ? "#2563eb" : "#0ea5e9",
      }));
    }
    return rows
      .filter((r) => r.role === "Chef")
      .map((r, idx) => ({
        id: getKey(r, idx),
        label: `${r.display_name} (Chef)`,
        value: r.kitchen_metrics.tickets_processed,
        displayValue: `${formatNumber(r.kitchen_metrics.tickets_processed)} tickets`,
        secondary: `Avg cook: ${formatMinutes(r.kitchen_metrics.avg_cook_mins)}`,
        fill: "#6366f1",
      }));
  }, [meta.currency, meta.currency_precision, rows]);

  const columns: ReportTableColumn<ShiftSummaryRowDTO>[] = useMemo(
    () => [
      {
        key: "staff",
        header: "Staff / Role",
        sortable: true,
        sortValue: (r) => `${r.display_name} ${r.role}`,
        render: (r) => (
          <div>
            <p className="font-medium text-on-surface">{r.display_name}</p>
            <p className="text-xs text-on-surface-variant">
              {r.role}
              {r.sales_person ? ` · PIN: ${r.sales_person}` : ""}
            </p>
          </div>
        ),
      },
      {
        key: "shift",
        header: "Shift Window",
        sortable: true,
        sortValue: (r) => r.shift_start || "",
        render: (r) => (
          <div className="text-xs">
            <p className="text-on-surface">{formatTimestamp(r.shift_start)}</p>
            <p className="text-on-surface-variant">
              {r.shift_end ? formatTimestamp(r.shift_end) : "Open shift"}
            </p>
          </div>
        ),
      },
      {
        key: "sessions",
        header: "Sessions / Covers",
        align: "right",
        sortable: true,
        sortValue: (r) => r.sessions_handled,
        render: (r) =>
          r.role === "Chef"
            ? `${formatNumber(r.kitchen_metrics.tickets_processed)} tickets`
            : `${formatNumber(r.sessions_handled)} / ${formatNumber(r.guest_covers)}`,
      },
      {
        key: "net_sales",
        header: "Net Sales",
        align: "right",
        sortable: true,
        sortValue: (r) => r.net_sales,
        render: (r) =>
          r.role === "Chef"
            ? "—"
            : formatReportMoney(r.net_sales, meta.currency, meta.currency_precision),
      },
      {
        key: "avg_spend",
        header: "Avg / Cover",
        align: "right",
        sortable: true,
        sortValue: (r) => r.avg_spend_per_cover,
        render: (r) =>
          r.role === "Chef"
            ? formatMinutes(r.kitchen_metrics.avg_cook_mins)
            : formatReportMoney(
                r.avg_spend_per_cover,
                meta.currency,
                meta.currency_precision,
              ),
      },
      {
        key: "variance",
        header: "Reconciliation Variance",
        align: "right",
        sortable: true,
        sortValue: (r) => rowVariance(r),
        render: (r) => {
          const variance = rowVariance(r);
          const tone = varianceTone(variance, rowShortages(r), rowOverages(r));
          return (
            <span
              className={
                tone === "danger"
                  ? "font-semibold text-error"
                  : tone === "warning"
                    ? "font-semibold text-amber-700 dark:text-amber-300"
                    : tone === "positive"
                      ? "font-medium text-emerald-700 dark:text-emerald-300"
                      : "text-on-surface-variant"
              }
            >
              {formatReportMoney(variance, meta.currency, meta.currency_precision)}
            </span>
          );
        },
      },
      {
        key: "slip",
        header: "Closing Slip",
        align: "right",
        render: (r) =>
          r.shift_ref && onOpenShiftSlip ? (
            <Button
              size="sm"
              variant="ghost"
              onClick={() => onOpenShiftSlip(r.shift_ref!)}
            >
              <FileText className="mr-1 size-3.5" />
              View slip
            </Button>
          ) : (
            <span className="text-xs text-on-surface-variant">
              {r.shift_ref || "Open / N/A"}
            </span>
          ),
      },
    ],
    [meta.currency, meta.currency_precision, onOpenShiftSlip],
  );

  const netTone = varianceTone(
    summary.total_variance,
    summary.total_shortages,
    summary.total_overages,
  );
  const offsettingZero =
    summary.total_variance === 0 &&
    ((summary.total_shortages ?? 0) > 0 || (summary.total_overages ?? 0) > 0);

  return (
    <div className="space-y-4">
      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <ReportKpiCard
          label="Net Sales (Deduplicated)"
          value={formatReportMoney(
            summary.total_net_sales,
            meta.currency,
            meta.currency_precision,
          )}
          subtitle={
            summary.sales_status === "restricted_or_unavailable"
              ? "Some invoice amounts are restricted or unavailable"
              : `${formatNumber(summary.employee_count)} staff · ${formatNumber(summary.total_sessions)} sessions · ${formatNumber(summary.total_covers)} covers`
          }
          tone={
            summary.sales_status === "restricted_or_unavailable" ? "warning" : "neutral"
          }
        />
        <ReportKpiCard
          label="Net Variance"
          value={formatReportMoney(
            summary.total_variance,
            meta.currency,
            meta.currency_precision,
          )}
          subtitle={
            offsettingZero
              ? "Offsetting shortages and overages present"
              : summary.total_variance === null
                ? "No reconciled shifts in result"
                : "Sum across reconciled tenders"
          }
          tone={netTone}
        />
        <ReportKpiCard
          label="Shortages / Overages"
          value={`${formatReportMoney(summary.total_shortages, meta.currency, meta.currency_precision)} / ${formatReportMoney(summary.total_overages, meta.currency, meta.currency_precision)}`}
          subtitle="Reported separately; never masked by net total"
          tone={
            (summary.total_shortages ?? 0) > 0
              ? "danger"
              : (summary.total_overages ?? 0) > 0
                ? "warning"
                : "neutral"
          }
        />
        <ReportKpiCard
          label="Reconciliation Coverage"
          value={`${formatNumber(summary.reconciled_shifts)} reconciled / ${formatNumber(summary.unreconciled_shifts)} unreconciled`}
          subtitle={`Walkouts: ${formatNumber(summary.total_walkouts)} · Cancellations: ${formatNumber(summary.total_cancellations)}`}
          tone={summary.unreconciled_shifts > 0 ? "warning" : "neutral"}
        />
      </div>

      <HorizontalBarChart
        title="Staff Activity Overview"
        subtitle="Role rows may share sessions and sales; KPI cards above show deduplicated totals."
        items={chartItems}
        selectedId={selectedRowKey}
        onSelect={(id) =>
          setSelectedRowKey((prev) => (prev === id ? null : id))
        }
      />

      <ReportDataTable
        columns={columns}
        rows={rows}
        getRowKey={getKey}
        defaultSortKey="net_sales"
        highlightedKey={selectedRowKey}
        emptyMessage="No shifts or chef activity matched the applied filters."
        renderDetails={(row) => (
          <div className="space-y-3 text-xs">
            <div className="flex flex-wrap gap-4 text-on-surface-variant">
              <span>Opening Entry: {row.pos_opening_entry || "N/A"}</span>
              <span>Closing Entry: {row.shift_ref || "Open / Unclosed"}</span>
              <span>Open Unpaid Tabs: {formatNumber(row.open_unpaid_tabs)}</span>
              <span>Walkouts: {formatNumber(row.walkouts_count)}</span>
              <span>Cancellations: {formatNumber(row.cancellations_count)}</span>
              {row.sales_persons && row.sales_persons.length > 0 ? (
                <span>PIN Attribution: {row.sales_persons.join(", ")}</span>
              ) : null}
            </div>

            {row.role === "Chef" ? (
              <div className="grid gap-2 sm:grid-cols-4">
                <MiniStat
                  label="Tickets Processed"
                  value={formatNumber(row.kitchen_metrics.tickets_processed)}
                />
                <MiniStat
                  label="Avg Cook Time"
                  value={formatMinutes(row.kitchen_metrics.avg_cook_mins)}
                />
                <MiniStat
                  label="Remakes"
                  value={formatNumber(row.kitchen_metrics.remakes)}
                />
                <MiniStat
                  label="Errors"
                  value={formatNumber(row.kitchen_metrics.errors)}
                />
              </div>
            ) : row.payment_reconciliation.length > 0 ? (
              <div className="overflow-x-auto rounded border border-outline-variant bg-surface-container-low">
                <table className="w-full text-left text-xs">
                  <thead className="border-b border-outline-variant text-on-surface-variant">
                    <tr>
                      <th className="px-3 py-2 font-medium">Mode of Payment</th>
                      <th className="px-3 py-2 text-right font-medium">Expected</th>
                      <th className="px-3 py-2 text-right font-medium">Counted</th>
                      <th className="px-3 py-2 text-right font-medium">Variance</th>
                    </tr>
                  </thead>
                  <tbody>
                    {row.payment_reconciliation.map((p) => (
                      <tr
                        key={p.mode_of_payment}
                        className="border-b border-outline-variant last:border-b-0"
                      >
                        <td className="px-3 py-1.5 font-medium text-on-surface">
                          {p.mode_of_payment}
                        </td>
                        <td className="px-3 py-1.5 text-right tabular-nums">
                          {formatReportMoney(
                            p.expected,
                            meta.currency,
                            meta.currency_precision,
                          )}
                        </td>
                        <td className="px-3 py-1.5 text-right tabular-nums">
                          {formatReportMoney(
                            p.counted,
                            meta.currency,
                            meta.currency_precision,
                          )}
                        </td>
                        <td className="px-3 py-1.5 text-right tabular-nums font-medium">
                          {formatReportMoney(
                            p.diff,
                            meta.currency,
                            meta.currency_precision,
                          )}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            ) : (
              <p className="text-on-surface-variant">
                Reconciliation status: {row.reconciliation_status}.
              </p>
            )}
          </div>
        )}
      />
    </div>
  );
}

function MiniStat({ label, value }: { label: string; value: string }) {
  return (
    <div className="rounded border border-outline-variant bg-surface-container-low px-3 py-2">
      <p className="text-[11px] text-on-surface-variant">{label}</p>
      <p className="mt-0.5 font-semibold text-on-surface">{value}</p>
    </div>
  );
}
