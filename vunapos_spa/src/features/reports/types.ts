export type ReportKey =
  | "order_kitchen_performance"
  | "kitchen_exceptions_waste"
  | "restaurant_shift_summary";

export type ReportCapability = {
  can_view: boolean;
  can_export: boolean;
  can_print: boolean;
};

export type ReportingScope = {
  company: string | null;
  restaurant: string | null;
  branch: string | null;
};

export type ReportingCapabilitiesDTO = {
  reports: Record<ReportKey, ReportCapability>;
  can_view_any_report: boolean;
  can_view_own_shift_history: boolean;
  can_print_shift_slip: boolean;
  can_lookup_other_shift_slips: boolean;
  site_timezone: string;
  server_now: string;
  default_scope: ReportingScope | null;
};

export type ReportFilterOptionField =
  | "company"
  | "restaurant"
  | "branch"
  | "kitchen_station"
  | "service_type"
  | "pos_profile"
  | "user"
  | "pos_opening_entry";

export type FilterOptionItem = {
  value: string;
  label: string;
};

export type FilterOptionsPageDTO = {
  items: FilterOptionItem[];
  next_cursor: string | null;
};

export type ReportDatePreset =
  | "today"
  | "yesterday"
  | "last_7_days"
  | "last_30_days"
  | "custom";

export type CommonReportFilters = {
  company: string;
  restaurant: string;
  branch: string;
  from_datetime: string;
  to_datetime: string;
};

export type KitchenReportFilters = CommonReportFilters & {
  kitchen_station?: string;
  service_type?: string;
  sla_target_mins?: number;
};

export type ShiftEmployeeRole = "All" | "Waiter" | "Cashier" | "Chef";

export type ShiftReportFilters = CommonReportFilters & {
  pos_profile?: string;
  employee_role?: ShiftEmployeeRole;
  user?: string;
  pos_opening_entry?: string;
  include_pin_attribution?: boolean;
};

export type ReportMetaDTO = {
  currency: string;
  currency_precision: number;
  generated_at: string;
  temporal_contract: string;
  elapsed_ms?: number;
  row_count?: number;
};

export type OrderKitchenSummaryDTO = {
  total_tickets: number;
  total_items_qty: number;
  prepared_items_qty: number;
  median_prep_mins: number | null;
  p90_prep_mins: number | null;
  sla_compliance_pct: number | null;
  sla_sample_count: number;
  remake_count: number;
  cancelled_count: number;
  prod_error_count: number;
  billed_at_checkout_count: number;
  waste_cost_amount: number | null;
  total_visits: number;
  guest_count: number;
  avg_visit_mins: number | null;
};

export type OrderKitchenRowDTO = {
  kitchen_station: string;
  station_label?: string | null;
  service_type: string;
  restaurant: string;
  branch: string;
  tickets: number;
  items_qty: number;
  prepared_items_qty: number;
  avg_accept_mins: number | null;
  median_accept_mins: number | null;
  p90_accept_mins: number | null;
  avg_queue_mins: number | null;
  median_queue_mins: number | null;
  p90_queue_mins: number | null;
  avg_cook_mins: number | null;
  median_cook_mins: number | null;
  p90_cook_mins: number | null;
  avg_serve_mins: number | null;
  median_serve_mins: number | null;
  p90_serve_mins: number | null;
  p90_prep_mins: number | null;
  sla_hit_pct: number | null;
  remakes: number;
  errors: number;
  visits: number;
  guest_count: number;
  avg_visit_mins: number | null;
};

export type OrderKitchenReportDTO = {
  filters: KitchenReportFilters;
  summary: OrderKitchenSummaryDTO;
  rows: OrderKitchenRowDTO[];
  meta: ReportMetaDTO;
};

export type KitchenExceptionsSummaryDTO = {
  remake_count: number;
  cancelled_count: number;
  prod_error_count: number;
  waste_cost_amount: number | null;
};

export type KitchenExceptionRowDTO = {
  kind: string;
  name?: string | null;
  kitchen_ticket: string;
  kitchen_station?: string | null;
  status?: string | null;
  remake_of?: string | null;
  remake_reason?: string | null;
  original_disposition?: string | null;
  actor?: string | null;
  outcome?: string | null;
  reason?: string | null;
  approved_by?: string | null;
  error_code?: string | null;
  error_message?: string | null;
  journal_entry?: string | null;
  occurred_at?: string | null;
};

export type KitchenExceptionsReportDTO = {
  filters: KitchenReportFilters;
  summary: KitchenExceptionsSummaryDTO;
  rows: KitchenExceptionRowDTO[];
  meta: ReportMetaDTO;
};

export type ShiftPaymentReconciliationDTO = {
  mode_of_payment: string;
  expected: number | null;
  counted: number | null;
  diff: number | null;
};

export type ShiftSummarySummaryDTO = {
  employee_count: number;
  total_sessions: number;
  total_covers: number;
  total_net_sales: number | null;
  sales_status: "complete" | "restricted_or_unavailable";
  total_walkouts: number;
  total_cancellations: number;
  total_variance: number | null;
  total_shortages: number | null;
  total_overages: number | null;
  reconciled_shifts: number;
  unreconciled_shifts: number;
};

export type ShiftSummaryRowDTO = {
  user: string;
  display_name: string;
  sales_person: string | null;
  sales_persons?: string[];
  role: "Waiter" | "Cashier" | "Chef" | "Unattributed" | string;
  shift_ref: string | null;
  pos_opening_entry?: string | null;
  shift_start: string | null;
  shift_end: string | null;
  sessions_handled: number;
  guest_covers: number;
  net_sales: number | null;
  avg_spend_per_cover: number | null;
  open_unpaid_tabs: number;
  walkouts_count: number;
  cancellations_count: number;
  payment_reconciliation: ShiftPaymentReconciliationDTO[];
  reconciliation_status: "complete" | "unavailable";
  sales_status: "complete" | "restricted_or_unavailable";
  kitchen_metrics: {
    tickets_processed: number;
    avg_cook_mins: number | null;
    remakes: number;
    errors: number;
  };
};

export type ShiftSummaryReportDTO = {
  filters: ShiftReportFilters;
  summary: ShiftSummarySummaryDTO;
  rows: ShiftSummaryRowDTO[];
  meta: ReportMetaDTO;
};

export type ShiftCloseSlipDTO = {
  pos_closing_entry: string | null;
  pos_opening_entry: string;
  company: string;
  restaurant: string;
  branch: string;
  pos_profile: string;
  currency: string;
  user: string;
  display_name: string;
  roles: string[];
  sales_person: string | null;
  shift_start: string | null;
  shift_end: string | null;
  sessions_handled: number;
  guest_covers: number;
  net_sales: number | null;
  avg_spend_per_cover: number | null;
  walkouts_count: number;
  cancellations_count: number;
  payment_reconciliation: ShiftPaymentReconciliationDTO[];
  total_variance: number | null;
  summary_state: "preview" | "finalized";
  generated_at: string;
  activity_state: "live" | string;
};

export type ShiftHistoryItemDTO = {
  pos_closing_entry: string;
  pos_opening_entry: string;
  pos_profile: string;
  company: string;
  restaurant: string;
  branch: string;
  shift_start: string | null;
  shift_end: string | null;
};

export type ShiftHistoryPageDTO = {
  items: ShiftHistoryItemDTO[];
  next_cursor: string | null;
};

export type ShiftSlipRenderDTO = {
  pos_closing_entry: string;
  print_format: string;
  html: string;
};
