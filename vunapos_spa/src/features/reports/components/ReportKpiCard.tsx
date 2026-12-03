import { cn } from "../../../lib/cn";
import type { MetricTone } from "../reportDefinitions";

type ReportKpiCardProps = {
  label: string;
  value: string;
  subtitle?: string;
  tone?: MetricTone;
};

const TONE_CLASSES: Record<MetricTone, string> = {
  neutral: "border-outline-variant bg-surface-container-low text-on-surface",
  positive:
    "border-emerald-500/40 bg-emerald-500/5 text-emerald-700 dark:text-emerald-300",
  warning:
    "border-amber-500/40 bg-amber-500/5 text-amber-700 dark:text-amber-300",
  danger: "border-error/40 bg-error-container/40 text-error",
};

export function ReportKpiCard({
  label,
  value,
  subtitle,
  tone = "neutral",
}: ReportKpiCardProps) {
  return (
    <div
      className={cn(
        "rounded-lg border p-3.5 transition-colors",
        TONE_CLASSES[tone],
      )}
    >
      <p className="text-xs font-medium text-on-surface-variant">{label}</p>
      <p className="mt-1 truncate text-lg font-semibold tabular-nums">
        {value}
      </p>
      {subtitle ? (
        <p className="mt-1 text-xs text-on-surface-variant">{subtitle}</p>
      ) : null}
    </div>
  );
}
