import { MobileFieldLabel } from "../../../components/ui/MobileFieldLabel";
import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type ReactNode,
  type RefObject,
} from "react";
import {
  CalendarDays,
  ChevronDown,
  ChevronRight,
  Search,
  SlidersHorizontal,
  X,
} from "lucide-react";
import { Button } from "../../../components/ui/Button";
import { navigateToInvoice } from "../../../lib/stores/navigationStore";
import { statusBadgeClass } from "../utils";
import type { ModeOfPaymentDTO } from "../types";
import type { Filters, History, HistoryInvoice } from "./InvoicesPage";

const field =
  "min-h-11 min-w-0 rounded-lg border border-outline-variant bg-surface px-3 text-sm focus:outline-none focus:border-primary";
const money = (value: number, currency?: string) =>
  new Intl.NumberFormat(undefined, {
    style: currency ? "currency" : "decimal",
    currency,
  }).format(value);
const date = (value: string) => value.slice(0, 10).split("-").reverse().join("/");
const time = (value?: string) =>
  value?.split(/[T ]/).pop()?.split(".")[0].split(":").slice(0, 2).join(":") || "";

export function HistoryDialog({
  title,
  onClose,
  children,
  anchor,
  onClear,
}: {
  title: string;
  onClose: () => void;
  children: ReactNode;
  anchor?: RefObject<HTMLButtonElement | null>;
  onClear?: () => void;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const panel = ref.current!;
    const previousFocus = document.activeElement as HTMLElement | null;
    const media = window.matchMedia("(min-width: 768px)");
    const position = () => {
      if (!anchor?.current) return;
      if (media.matches) {
        const rect = anchor.current.getBoundingClientRect();
        const width = Math.min(360, window.innerWidth - 24);
        const top = Math.min(rect.bottom + 8, window.innerHeight - 200);
        Object.assign(panel.style, {
          margin: "0",
          top: `${Math.max(12, top)}px`,
          left: `${Math.max(12, Math.min(rect.right - width, window.innerWidth - width - 12))}px`,
          bottom: "auto",
          width: `${width}px`,
          maxHeight: `${window.innerHeight - Math.max(12, top) - 12}px`,
        });
      } else {
        Object.assign(panel.style, {
          margin: "0",
          top: "auto",
          left: "0",
          bottom: "0",
          width: "100%",
          maxHeight: "90dvh",
        });
      }
    };
    const present = () => {
      panel.close();
      if (anchor && media.matches) panel.show();
      else panel.showModal();
      position();
    };
    const outside = (event: PointerEvent) => {
      if (
        anchor &&
        media.matches &&
        !panel.contains(event.target as Node) &&
        !anchor.current?.contains(event.target as Node)
      )
        onClose();
    };
    const escape = (event: KeyboardEvent) => {
      if (event.key === "Escape") onClose();
    };
    present();
    panel.focus();
    document.addEventListener("pointerdown", outside);
    document.addEventListener("keydown", escape);
    window.addEventListener("resize", position);
    window.addEventListener("scroll", position, true);
    media.addEventListener("change", present);
    return () => {
      document.removeEventListener("pointerdown", outside);
      document.removeEventListener("keydown", escape);
      window.removeEventListener("resize", position);
      window.removeEventListener("scroll", position, true);
      media.removeEventListener("change", present);
      previousFocus?.focus();
    };
  }, [anchor, onClose]);
  return (
    <dialog
      ref={ref}
      tabIndex={-1}
      onCancel={onClose}
      onClick={(event) => {
        const rect = event.currentTarget.getBoundingClientRect();
        if (
          event.target === event.currentTarget &&
          (event.clientX < rect.left ||
            event.clientX > rect.right ||
            event.clientY < rect.top ||
            event.clientY > rect.bottom)
        )
          onClose();
      }}
      aria-label={title}
      className={`retail-theme fixed z-[80] m-auto max-h-[90dvh] w-[calc(100%_-_2rem)] max-w-lg overflow-auto rounded-xl border border-outline-variant bg-surface p-4 text-on-surface shadow-md outline-none backdrop:bg-black/25 ${anchor ? "rounded-b-none md:rounded-b-xl" : ""}`}
    >
      <div className="mb-3 flex items-center justify-between border-b border-outline-variant pb-2">
        <h3 className="font-semibold">{title}</h3>
        {onClear ? (
          <button
            className="ml-auto min-h-11 px-2 text-xs text-on-surface-variant hover:text-primary"
            onClick={onClear}
          >
            Clear
          </button>
        ) : null}
        <button aria-label="Close dialog" className="p-3" onClick={onClose}>
          <X size={20} />
        </button>
      </div>
      {children}
    </dialog>
  );
}

export function SubmittedInvoiceHistory({
  filters,
  update,
  paymentModes,
  currentShiftAvailable,
  history,
  error,
  loading,
  currency,
  start,
  setStart,
  documentType = "Invoice",
  renderActions,
  onRetry,
  searchVisible = true,
}: {
  filters: Filters;
  update: (key: keyof Filters, value: string) => void;
  clearFilters: () => void;
  paymentModes: ModeOfPaymentDTO[];
  currentShiftAvailable: boolean;
  history: History | null;
  error: string;
  loading: boolean;
  currency?: string;
  start: number;
  setStart: (start: number) => void;
  documentType?: "Invoice" | "Order" | "Draft Order" | "Draft Invoice";
  renderActions?: (row: HistoryInvoice) => ReactNode;
  onRetry?: () => void;
  searchVisible?: boolean;
}) {
  const isOrder = documentType.includes("Order");
  const isDraft = documentType.startsWith("Draft");
  const noun = isOrder ? "orders" : "invoices";
  const [dialog, setDialog] = useState<"filters" | "dates" | "summary" | null>(
    null,
  );
  const [draft, setDraft] = useState(filters);
  const updateDraft = (key: keyof Filters, value: string) => setDraft(current => ({ ...current, [key]: value }));
  const openDialog = (kind: "filters" | "dates") => { setDraft(filters); setDialog(kind); };
  const [query, setQuery] = useState(filters.search || "");
  const filterAnchor = useRef<HTMLButtonElement>(null);
  const dateAnchor = useRef<HTMLButtonElement>(null);
  const loadMoreRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const target = loadMoreRef.current;
    if (!target || loading || error || !history?.has_more || documentType === "Draft Invoice") return;
    const observer = new IntersectionObserver(entries => {
      if (entries.some(entry => entry.isIntersecting)) {
        observer.disconnect();
        setStart(start + 50);
      }
    }, { rootMargin: "160px" });
    observer.observe(target);
    return () => observer.disconnect();
  }, [documentType, error, history?.has_more, loading, setStart, start]);
  const closeDialog = useCallback(() => setDialog(null), []);
  useEffect(() => {
    const timer = setTimeout(() => {
      if (query !== (filters.search || "")) update("search", query);
    }, 300);
    return () => clearTimeout(timer);
  }, [query, filters.search, update]);
  const activeCount = [
    filters.invoice,
    filters.customer,
    filters.status,
    filters.payment_mode,
    filters.sale_type,
    filters.from_date || filters.to_date,
    currentShiftAvailable && filters.current_shift === "1",
  ].filter(Boolean).length;
  const shift = (
    <label className="flex min-h-11 items-center gap-2 text-sm">
      <input
        type="checkbox"
        className="accent-primary"
        checked={filters.current_shift === "1"}
        onChange={(e) => update("current_shift", e.target.checked ? "1" : "0")}
      />
      Current shift
    </label>
  );
  const status = (row: HistoryInvoice) => (
    <span
      className={`inline-flex rounded-full px-2 py-0.5 text-xs ${statusBadgeClass(row.workflow_enabled && row.workflow_state ? row.workflow_state : row.status, Boolean(row.workflow_enabled && row.workflow_state))}`}
    >
      {row.workflow_enabled && row.workflow_state
        ? row.workflow_state
        : row.status}
    </span>
  );
  const open = (row: HistoryInvoice) =>
    navigateToInvoice(row.name, row.doctype);
  return (
    <div className="retail-theme space-y-4">
      <div data-history-search className={`sticky top-8 z-20 flex items-center gap-2 bg-surface py-1 md:static ${searchVisible || dialog ? "" : "max-md:pointer-events-none max-md:invisible"}`}>
        <label className={`${field} flex flex-1 items-center gap-2`}>
          <Search size={16} className="shrink-0 text-on-surface-variant" />
          <input
            aria-label="Search transactions"
            placeholder={isOrder ? "Order or customer…" : "Invoice or customer…"}
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            className="min-w-0 flex-1 bg-transparent py-2 outline-none"
          />
        </label>
        <button
          ref={dateAnchor}
          className={`${field} hidden items-center gap-2 sm:flex`}
          onClick={() => openDialog("dates")}
        >
          <CalendarDays size={16} />
          Date range{filters.from_date || filters.to_date ? " · 1" : ""}
        </button>
        <button
          ref={filterAnchor}
          className={`${field} flex items-center gap-2`}
          aria-label={`Filters${activeCount ? ` (${activeCount})` : ""}`}
          aria-expanded={dialog === "filters"}
          aria-haspopup="dialog"
          onClick={() =>
            openDialog("filters")
          }
        >
          <SlidersHorizontal size={16} />
          <span className="hidden sm:inline">Filters</span>
          {activeCount ? (
            <span className="text-xs text-primary">{activeCount}</span>
          ) : null}
        </button>
        {currentShiftAvailable ? (
          <div className="hidden lg:block">{shift}</div>
        ) : null}
      </div>
      {error ? (
        <p role="alert" className="text-sm text-error">
          {error}
          {onRetry ? <button className="ml-2 min-h-11 underline" onClick={onRetry}>Retry</button> : null}
        </p>
      ) : null}
      {loading && !history ? (
        <p role="status" className="text-sm text-on-surface-variant">
          Loading {noun}…
        </p>
      ) : null}
      {history ? (
        <>
          <div className="flex flex-wrap items-center justify-between gap-2 text-sm">
            <span className="text-on-surface-variant">
              {history.summary.invoice_count} {noun}
            </span>
            {!isDraft && !(isOrder && filters.status === "Draft") ? <button
              aria-label="View sales summary"
              onClick={() => setDialog("summary")}
              className="flex min-h-11 items-center gap-2 tabular-nums"
            >
              <strong className="font-medium">
                {money(history.summary.gross_sales, currency)}
              </strong>
              <span className="hidden text-on-surface-variant sm:inline">
                {isOrder ? "Submitted total" : "Gross sales"}
              </span>
              <ChevronDown size={16} />
            </button> : null}
          </div>
          {!history.invoices.length ? (
            <p className="py-12 text-center text-sm text-on-surface-variant">
              No {noun} match these filters.
            </p>
          ) : (
            <>
              <table className="hidden w-full table-fixed text-left text-sm md:table">
                <thead className="text-xs font-normal text-on-surface-variant">
                  <tr>
                    <th className={`${renderActions ? "" : "w-[35%]"} pb-3 font-normal`}>
                      Customer / {isOrder ? "Order" : "Invoice"}
                    </th>
                    <th className={`${renderActions ? "w-28" : "w-[23%]"} font-normal`}>Date &amp; time</th>
                    <th className={`${renderActions ? "w-36" : "w-[23%]"} pr-4 text-right font-normal`}>
                      Total ({currency})
                    </th>
                    <th className={`${renderActions ? "w-24" : ""} font-normal`}>Status</th>
                    {renderActions ? <th className="w-24 lg:w-52 text-right font-normal">Actions</th> : null}
                    <th className="w-8">
                      <span className="sr-only">Open</span>
                    </th>
                  </tr>
                </thead>
                <tbody>
                  {history.invoices.map((row) => (
                    <tr
                      key={row.name}
                      tabIndex={0}
                      aria-label={`Open ${row.name}`}
                      onClick={() => open(row)}
                      onKeyDown={(e) => {
                        if (e.target === e.currentTarget && (e.key === "Enter" || e.key === " ")) {
                          e.preventDefault();
                          open(row);
                        }
                      }}
                      className="cursor-pointer border-t border-outline-variant hover:bg-surface-container-low focus-visible:outline-primary"
                    >
                      <td className="py-3 pr-4">
                        <div
                          className="truncate"
                          title={row.customer_name || row.customer}
                        >
                          {row.customer_name || row.customer}
                        </div>
                        <div className="break-all text-xs text-on-surface-variant">
                          {row.name}
                        </div>
                      </td>
                      <td className="py-3 text-xs">
                        <div>{date(row.posting_date)}</div>
                        <div className="text-on-surface-variant">
                          {time(row.posting_time)}
                        </div>
                      </td>
                      <td className="break-words py-3 pr-4 text-right font-medium tabular-nums">
                        {money(row.grand_total, row.currency || currency)}
                      </td>
                      <td>{status(row)}</td>
                      {renderActions ? <td onClick={(e) => e.stopPropagation()}>{renderActions(row)}</td> : null}
                      <td>
                        <ChevronRight
                          size={16}
                          className="text-on-surface-variant"
                        />
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
              <div className="md:hidden">
                {history.invoices.map((row, index) => (
                  <div key={row.name}>
                    {index === 0 ||
                    history.invoices[index - 1].posting_date !==
                      row.posting_date ? (
                      <h3 className={`${index ? "mt-5" : ""} mb-1 rounded-md bg-surface-container-low px-2 py-2 text-xs text-on-surface-variant`}>
                        {date(row.posting_date)}
                      </h3>
                    ) : null}
                    <div className="border-b border-outline-variant py-3">
                    <button
                      onClick={() => open(row)}
                      aria-label={`Open ${row.name}`}
                      className="w-full space-y-2 py-1 text-left text-sm focus-visible:outline-primary"
                    >
                      <div className="flex items-start justify-between gap-3">
                        <span className="min-w-0 flex-1 break-words">
                          {row.customer_name || row.customer}
                        </span>
                        <strong className="max-w-[50%] break-words text-right font-medium tabular-nums">
                          {money(row.grand_total, row.currency || currency)}
                        </strong>
                      </div>
                      <div className="flex items-center justify-between gap-2">
                        <span className="min-w-0 break-all text-xs text-on-surface-variant">{row.name}</span>
                        {renderActions ? status(row) : null}
                      </div>
                      {!renderActions ? <div className="flex items-center justify-between gap-2">
                        <span className="text-xs text-on-surface-variant">
                          {date(row.posting_date)}{time(row.posting_time) ? ` · ${time(row.posting_time)}` : ""}
                        </span>
                        {status(row)}
                      </div> : null}
                    </button>
                    {renderActions ? <div className="flex flex-wrap items-center justify-between gap-2">
                      <span className="text-xs text-on-surface-variant">{date(row.posting_date)}{time(row.posting_time) ? ` · ${time(row.posting_time)}` : ""}</span>
                      {renderActions(row)}
                    </div> : null}
                    </div>
                  </div>
                ))}
              </div>
            </>
          )}
          {documentType !== "Draft Invoice" ? <div ref={loadMoreRef} className="min-h-4 text-center text-sm text-on-surface-variant" role="status">
            {loading && !error ? "Loading more…" : null}
          </div> : null}
        </>
      ) : null}
      {dialog ? (
        <HistoryDialog
          title={
            dialog === "summary"
              ? "Sales summary"
              : dialog === "dates"
                ? "Date range"
                : "Filters"
          }
          onClose={closeDialog}
          anchor={
            dialog === "filters"
              ? filterAnchor
              : dialog === "dates"
                ? dateAnchor
                : undefined
          }
          onClear={
            dialog === "summary"
              ? undefined
              : () => {
                  if (dialog === "dates") {
                    updateDraft("from_date", "");
                    updateDraft("to_date", "");
                  } else {
                    setDraft(current => Object.fromEntries(Object.keys(current).map(key => [key, key === "current_shift" ? "0" : ""])) as Filters);
                  }
                }
          }
        >
          {dialog === "summary" && history ? (
            <dl className="space-y-3 text-sm">
              {(
                [
                  [isOrder ? "Submitted total" : "Gross sales", history.summary.gross_sales],
                  ["Returns", history.summary.returns],
                  ["Net sales", history.summary.net_sales],
                  ["Outstanding", history.summary.outstanding],
                  ["Credit sales", history.summary.credit_sales],
                  ["Credit outstanding", history.summary.credit_outstanding],
                ] as const
              ).map(([label, amount]) => (
                <div key={label} className="flex justify-between gap-4">
                  <dt className="text-on-surface-variant">{label}</dt>
                  <dd className="text-right tabular-nums">
                    {money(amount, currency)}
                  </dd>
                </div>
              ))}
            </dl>
          ) : (
            <div className="grid gap-3 pb-[env(safe-area-inset-bottom)]">
              {dialog === "filters" && currentShiftAvailable ? (
                <label className="flex min-h-11 items-center justify-between gap-3 text-sm">
                  Current shift only
                  <span className="relative inline-flex shrink-0 items-center">
                  <input
                    type="checkbox"
                    role="switch"
                    className="peer sr-only"
                    checked={draft.current_shift === "1"}
                    onChange={(e) =>
                      updateDraft("current_shift", e.target.checked ? "1" : "0")
                    }
                  />
                  <span aria-hidden="true" className="h-5 w-9 rounded-full bg-surface-container-high transition-colors peer-checked:bg-primary peer-focus-visible:outline-2 peer-focus-visible:outline-offset-2 peer-focus-visible:outline-primary" />
                  <span aria-hidden="true" className="absolute left-0.5 size-4 rounded-full bg-surface transition-transform peer-checked:translate-x-4" />
                  </span>
                </label>
              ) : null}
              <div className="grid grid-cols-2 gap-2 border-b border-outline-variant pb-4">
                {(["from_date", "to_date"] as const).map((key) => (
                  <MobileFieldLabel key={key} className="grid gap-1 text-sm" label={key === "from_date" ? "From date" : "To date"}>
                    <input
                      type="date"
                      className={field}
                      value={draft[key]}
                      onChange={(e) => updateDraft(key, e.target.value)}
                    />
                  </MobileFieldLabel>
                ))}
              </div>
              {dialog === "filters" ? (
                <>
                  {(
                    [
                      [
                        "status",
                        "Status",
                        isOrder ? ["Draft", "Submitted", "To Deliver and Bill", "To Bill", "To Deliver", "Completed", "Closed", "On Hold", "Cancelled"] : [
                          "Paid",
                          "Partly Paid",
                          "Unpaid",
                          "Overdue",
                          "Credit Note",
                          "Cancelled",
                        ],
                      ],
                      [
                        "payment_mode",
                        "Payment mode",
                        paymentModes.map((p) => p.mode_of_payment),
                      ],
                      ["sale_type", "Sale type", ["Cash Sale", "Credit Sale"]],
                    ] as const
                  ).filter(([key]) => documentType !== "Draft Invoice" && !(isOrder && key === "sale_type") && !(isDraft && key === "payment_mode")).map(([key, label, options]) => (
                    <MobileFieldLabel
                      key={key}
                      className="grid grid-cols-[1fr_1fr] items-center gap-3 text-sm"
                     label={<> {label} </>}>
                    <select
                        className={field}
                        value={draft[key]}
                        onChange={(e) => updateDraft(key, e.target.value)}
                      >
                        <option value="">All</option>
                        {options.map((option) => (
                          <option key={option}>{option}</option>
                        ))}
                      </select>
                    </MobileFieldLabel>
                  ))}
                  {draft.invoice || draft.customer ? (
                    <p className="text-sm">
                      Saved filters:{" "}
                      {[draft.invoice, draft.customer]
                        .filter(Boolean)
                        .join(" · ")}
                    </p>
                  ) : null}
                </>
              ) : null}
              {draft.from_date && draft.to_date && draft.from_date > draft.to_date ? <p role="alert" className="text-sm text-error">From date must be on or before To date.</p> : null}
              <div className="border-t border-outline-variant pt-3">
                <Button className="w-full" disabled={!!(draft.from_date && draft.to_date && draft.from_date > draft.to_date)} onClick={() => { for (const key of Object.keys(draft) as (keyof Filters)[]) { if (draft[key] !== filters[key]) update(key, draft[key] || ""); } setQuery(draft.search || ""); closeDialog(); }}>
                  Apply
                </Button>
              </div>
            </div>
          )}
        </HistoryDialog>
      ) : null}
    </div>
  );
}
