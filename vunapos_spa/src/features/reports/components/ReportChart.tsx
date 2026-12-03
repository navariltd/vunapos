import { useState } from "react";
import { cn } from "../../../lib/cn";

export type GroupedSeries = {
  key: string;
  label: string;
  colorClass: string;
  fill: string;
};

export type GroupedBarDatum = {
  id: string;
  label: string;
  values: Record<string, number | null>;
};

type GroupedBarChartProps = {
  title: string;
  subtitle?: string;
  data: GroupedBarDatum[];
  series: GroupedSeries[];
  unit?: string;
  formatValue?: (v: number | null) => string;
  selectedId?: string | null;
  onSelectGroup?: (id: string) => void;
};

export function GroupedBarChart({
  title,
  subtitle,
  data,
  series,
  unit = "",
  formatValue = (v) => (v === null ? "N/A" : `${v.toFixed(1)}${unit}`),
  selectedId,
  onSelectGroup,
}: GroupedBarChartProps) {
  const [hiddenSeries, setHiddenSeries] = useState<Record<string, boolean>>({});
  const [hovered, setHovered] = useState<{
    groupLabel: string;
    seriesLabel: string;
    value: number | null;
  } | null>(null);

  const visibleSeries = series.filter((s) => !hiddenSeries[s.key]);
  const maxVal = Math.max(
    1,
    ...data.flatMap((group) =>
      visibleSeries.map((s) => {
        const val = group.values[s.key];
        return typeof val === "number" && Number.isFinite(val) && val > 0 ? val : 0;
      }),
    ),
  );

  const chartHeight = 200;
  const padTop = 16;
  const padBottom = 42;
  const padLeft = 40;
  const plotHeight = chartHeight - padTop - padBottom;
  const groupWidth = Math.max(72, visibleSeries.length * 18 + 24);
  const svgWidth = Math.max(360, padLeft + data.length * groupWidth + 20);

  return (
    <div className="rounded-lg border border-outline-variant bg-surface-container-low p-4">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div>
          <h3 className="text-sm font-semibold text-on-surface">{title}</h3>
          {subtitle ? (
            <p className="mt-0.5 text-xs text-on-surface-variant">{subtitle}</p>
          ) : null}
        </div>
        <div className="flex flex-wrap gap-1.5" role="group" aria-label="Chart series toggles">
          {series.map((s) => {
            const hidden = Boolean(hiddenSeries[s.key]);
            return (
              <button
                key={s.key}
                type="button"
                aria-pressed={!hidden}
                onClick={() =>
                  setHiddenSeries((prev) => ({ ...prev, [s.key]: !prev[s.key] }))
                }
                className={cn(
                  "inline-flex items-center gap-1.5 rounded-full border px-2.5 py-0.5 text-xs font-medium transition-opacity",
                  hidden
                    ? "border-outline-variant text-on-surface-variant opacity-50"
                    : "border-outline-variant bg-surface text-on-surface",
                )}
              >
                <span
                  className="inline-block size-2.5 rounded-full"
                  style={{ backgroundColor: s.fill }}
                />
                {s.label}
              </button>
            );
          })}
        </div>
      </div>

      <div className="mt-2 min-h-[20px] text-xs text-on-surface-variant">
        {hovered ? (
          <span>
            <strong className="text-on-surface">{hovered.groupLabel}</strong> ·{" "}
            {hovered.seriesLabel}:{" "}
            <strong className="tabular-nums text-on-surface">
              {formatValue(hovered.value)}
            </strong>
          </span>
        ) : (
          <span>Hover or focus bars for exact values. Click a group to highlight.</span>
        )}
      </div>

      {data.length === 0 ? (
        <p className="py-8 text-center text-xs text-on-surface-variant">
          No chartable groups for the current result.
        </p>
      ) : (
        <div className="mt-2 overflow-x-auto">
          <svg
            role="img"
            aria-label={title}
            viewBox={`0 0 ${svgWidth} ${chartHeight}`}
            className="h-[210px] w-full min-w-[360px]"
          >
            {[0, 0.25, 0.5, 0.75, 1].map((tick) => {
              const y = padTop + plotHeight * (1 - tick);
              const val = maxVal * tick;
              return (
                <g key={tick}>
                  <line
                    x1={padLeft}
                    x2={svgWidth - 10}
                    y1={y}
                    y2={y}
                    stroke="currentColor"
                    strokeOpacity={0.12}
                    strokeDasharray={tick === 0 ? undefined : "3 3"}
                  />
                  <text
                    x={padLeft - 6}
                    y={y + 3}
                    textAnchor="end"
                    fontSize={10}
                    fill="currentColor"
                    opacity={0.65}
                  >
                    {val >= 100 ? Math.round(val) : val.toFixed(1)}
                  </text>
                </g>
              );
            })}

            {data.map((group, groupIndex) => {
              const gx = padLeft + groupIndex * groupWidth + 10;
              const barGap = 4;
              const barW =
                visibleSeries.length > 0
                  ? Math.max(
                      8,
                      Math.min(
                        20,
                        (groupWidth - 20 - barGap * (visibleSeries.length - 1)) /
                          visibleSeries.length,
                      ),
                    )
                  : 12;
              const isSelected = selectedId === group.id;

              return (
                <g
                  key={group.id}
                  onClick={() => onSelectGroup?.(group.id)}
                  className={onSelectGroup ? "cursor-pointer" : undefined}
                >
                  {isSelected ? (
                    <rect
                      x={gx - 4}
                      y={padTop - 4}
                      width={groupWidth - 12}
                      height={plotHeight + 8}
                      rx={4}
                      fill="currentColor"
                      fillOpacity={0.07}
                    />
                  ) : null}

                  {visibleSeries.map((s, sIndex) => {
                    const val = group.values[s.key];
                    const numeric =
                      typeof val === "number" && Number.isFinite(val) && val > 0 ? val : 0;
                    const h = (numeric / maxVal) * plotHeight;
                    const bx = gx + sIndex * (barW + barGap);
                    const by = padTop + plotHeight - h;
                    return (
                      <rect
                        key={s.key}
                        x={bx}
                        y={numeric > 0 ? by : padTop + plotHeight - 2}
                        width={barW}
                        height={numeric > 0 ? Math.max(2, h) : 2}
                        rx={2}
                        fill={s.fill}
                        fillOpacity={val === null ? 0.2 : 0.9}
                        tabIndex={0}
                        aria-label={`${group.label} ${s.label}: ${formatValue(val)}`}
                        onMouseEnter={() =>
                          setHovered({
                            groupLabel: group.label,
                            seriesLabel: s.label,
                            value: val,
                          })
                        }
                        onFocus={() =>
                          setHovered({
                            groupLabel: group.label,
                            seriesLabel: s.label,
                            value: val,
                          })
                        }
                        onMouseLeave={() => setHovered(null)}
                      />
                    );
                  })}

                  <text
                    x={gx + (groupWidth - 20) / 2}
                    y={chartHeight - 16}
                    textAnchor="middle"
                    fontSize={10}
                    fill="currentColor"
                    opacity={isSelected ? 1 : 0.8}
                    fontWeight={isSelected ? 600 : 400}
                  >
                    {group.label.length > 14 ? `${group.label.slice(0, 13)}…` : group.label}
                  </text>
                </g>
              );
            })}
          </svg>
        </div>
      )}
    </div>
  );
}

export type HorizontalBarItem = {
  id: string;
  label: string;
  value: number;
  displayValue: string;
  fill?: string;
  secondary?: string;
};

type HorizontalBarChartProps = {
  title: string;
  subtitle?: string;
  items: HorizontalBarItem[];
  selectedId?: string | null;
  onSelect?: (id: string) => void;
};

export function HorizontalBarChart({
  title,
  subtitle,
  items,
  selectedId,
  onSelect,
}: HorizontalBarChartProps) {
  const maxVal = Math.max(1, ...items.map((item) => Math.abs(item.value)));

  return (
    <div className="rounded-lg border border-outline-variant bg-surface-container-low p-4">
      <h3 className="text-sm font-semibold text-on-surface">{title}</h3>
      {subtitle ? (
        <p className="mt-0.5 text-xs text-on-surface-variant">{subtitle}</p>
      ) : null}

      {items.length === 0 ? (
        <p className="py-6 text-center text-xs text-on-surface-variant">
          No chart data for the current result.
        </p>
      ) : (
        <div className="mt-3 space-y-2.5" role="list" aria-label={title}>
          {items.map((item) => {
            const pct = Math.max(2, (Math.abs(item.value) / maxVal) * 100);
            const isSelected = selectedId === item.id;
            return (
              <button
                key={item.id}
                type="button"
                role="listitem"
                onClick={() => onSelect?.(item.id)}
                className={cn(
                  "block w-full rounded-md p-1.5 text-left transition-colors",
                  onSelect ? "hover:bg-surface-container-high" : "cursor-default",
                  isSelected && "bg-surface-container-high ring-1 ring-primary",
                )}
              >
                <div className="flex items-baseline justify-between gap-2 text-xs">
                  <span className="truncate font-medium text-on-surface">
                    {item.label}
                  </span>
                  <span className="shrink-0 tabular-nums font-semibold text-on-surface">
                    {item.displayValue}
                  </span>
                </div>
                <div className="mt-1 h-2.5 w-full overflow-hidden rounded-full bg-surface">
                  <div
                    className="h-full rounded-full transition-all"
                    style={{
                      width: `${pct}%`,
                      backgroundColor: item.fill || "#2563eb",
                    }}
                  />
                </div>
                {item.secondary ? (
                  <p className="mt-0.5 text-[11px] text-on-surface-variant">
                    {item.secondary}
                  </p>
                ) : null}
              </button>
            );
          })}
        </div>
      )}
    </div>
  );
}
