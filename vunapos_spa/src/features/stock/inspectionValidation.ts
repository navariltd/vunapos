type InspectionInput = {
  sample_size: number | string;
  readings: { numeric: number | boolean; manual_inspection?: number | boolean; values: string[]; reading_value?: string }[];
};

/** Additional-row definitions only. Formula evaluation remains server-owned. */
export function inspectionCriteriaErrors(readings: { specification: string; additional?: boolean; numeric: number | boolean; manual_inspection?: number | boolean; min_value?: number; max_value?: number; value?: string }[]) {
  const seen = new Set<string>();
  return readings.map(row => {
    const name = row.specification.trim();
    const errors: Partial<Record<"specification" | "min_value" | "max_value" | "value", string>> = {};
    if (row.additional) {
      if (!name || name.length > 140) errors.specification = "Enter a parameter name of up to 140 characters.";
      else if (seen.has(name)) errors.specification = "This parameter is already included.";
      if (!row.manual_inspection) {
        if (row.numeric) {
          if (!Number.isFinite(row.min_value)) errors.min_value = "Enter a valid minimum.";
          if (!Number.isFinite(row.max_value)) errors.max_value = "Enter a valid maximum.";
          if (Number(row.min_value) > Number(row.max_value)) errors.min_value = "Minimum must not exceed maximum.";
        } else if (!row.value?.trim() || row.value.trim().length > 140) errors.value = "Enter an acceptance value of up to 140 characters.";
      }
    }
    seen.add(name);
    return errors;
  });
}

/** Mirrors existing inspection_service input requirements, not acceptance calculations. */
export function inspectionInputErrors(inspection: InspectionInput) {
  const sample = Number(inspection.sample_size);
  return {
    sample: !Number.isFinite(sample) || sample <= 0 ? "Enter a sample size greater than zero." : "",
    readings: inspection.readings.map(row => row.manual_inspection ? "" : row.numeric
      ? row.values.some(value => String(value ?? "").trim()) ? "" : "Enter at least one reading."
      : row.reading_value?.trim() ? "" : "Enter the observed value."),
  };
}
