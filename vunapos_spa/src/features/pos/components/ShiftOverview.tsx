import { useId, useState, type ReactNode } from "react";
import { ChevronDown, RefreshCw } from "lucide-react";
import { Button } from "../../../components/ui/Button";
import type { POSClosingPreviewDTO } from "../types";
import { formatCurrency } from "../utils";
import { navigateToInvoice } from "../../../lib/stores/navigationStore";

export function ShiftOverview({
  profile, preview, currency, loading, refreshing = false, disabled, onRefresh, onClose, onBack, cashOperations, notice, status: sessionStatus,
}: {
  profile: string; preview: POSClosingPreviewDTO | null; currency?: string;
  status?: string;
  loading: boolean; refreshing?: boolean; disabled: boolean;
  onRefresh: () => void; onClose: () => void; onBack: () => void;
  cashOperations?: ReactNode; notice?: ReactNode;
}) {
  const money = (value: number | null | undefined) =>
    typeof value === "number" && Number.isFinite(value) ? formatCurrency(value, currency) : "Unavailable";
  const activity = preview?.payment_activity;
  const invoices = preview?.invoices ?? [];
  const close = <Button disabled={disabled || preview?.can_close === false} onClick={onClose} className="w-full md:w-auto">Close shift</Button>;
  const status = preview?.session?.status || sessionStatus;
  return <div className="flex h-full min-h-0 flex-col bg-background text-on-surface">
    <div className="min-h-0 flex-1 overflow-y-auto">
      <div className="mx-auto flex max-w-5xl flex-col gap-5 p-4 md:p-6">
        <header className="flex flex-wrap items-start justify-between gap-3">
          <div className="min-w-0 flex-1">
            <h1 className="text-lg font-semibold">Shift overview</h1>
            <p className="mt-1 break-words text-sm">{profile}</p>
            <p className="break-all text-xs text-on-surface-variant">{preview?.opening_entry}</p>
            {status && <span className={`mt-2 inline-block rounded-full px-2 py-1 text-xs font-medium ${status === "OPEN" ? "bg-success/10 text-success" : "bg-surface-container text-on-surface"}`}>{status === "OPEN" ? "Active" : status.replaceAll("_", " ")}</span>}
          </div>
          <div className="flex items-center gap-2">
            <Button variant="outline" className="size-11 p-0" aria-label="Refresh totals" title="Refresh totals" disabled={loading || refreshing} onClick={onRefresh}>
              <RefreshCw aria-hidden className={`size-4 ${loading || refreshing ? "animate-spin motion-reduce:animate-none" : ""}`} />
            </Button>
            <div className="hidden md:block"><Button variant="ghost" onClick={onBack}>Back to POS</Button></div>
            {preview && <div className="hidden md:block">{close}</div>}
          </div>
        </header>
        {notice}
        {preview?.can_close === false && <section aria-label="Sales needing attention" className="space-y-3 rounded-lg border border-outline-variant p-4">
          <h2 className="font-semibold">Sales needing attention</h2>
          <p className="text-sm text-on-surface-variant">These sales must finish submitting before you close the shift. Totals below include submitted invoices only.</p>
          <div className="divide-y divide-outline-variant">{preview.checkout_blockers?.map(row => <div key={row.name} className="space-y-2 py-3 text-sm">
            <div className="flex flex-wrap items-center justify-between gap-2"><span className="break-all font-medium">{row.name}</span><span className="text-on-surface-variant">{row.status}</span></div>
            <p className="break-words">{row.error || "Submission is pending. Refresh totals to check its progress."}</p>
            <div className="flex flex-wrap gap-3"><Button variant="outline" onClick={() => navigateToInvoice(row.name, row.doctype)}>Review invoice</Button>
              {row.checkout && <a className="inline-flex min-h-11 items-center text-primary" href={`/app/vunapos-checkout/${encodeURIComponent(row.checkout)}`} target="_blank" rel="noreferrer">Review in Desk</a>}
            </div>
          </div>)}</div>
          {preview.checkout_blockers_restricted && <p className="text-sm">Some pending sales require a manager with invoice access to review them.</p>}
          {preview.checkout_blockers_more && <p className="text-sm">More pending sales remain. Review the checkout queue and refresh after resolving these.</p>}
        </section>}
        {loading && <p role="status" className="text-sm text-on-surface-variant">Loading shift totals…</p>}
        {preview && <>
          <section aria-label="Sales overview" className="grid grid-cols-2 gap-4 rounded-xl bg-surface-container p-4 tabular-nums md:grid-cols-[2fr_1fr_1fr]">
            <div className="col-span-2 min-w-0 md:col-span-1"><p className="text-sm text-on-surface-variant">Grand total</p><p className="mt-1 break-words text-2xl font-semibold">{money(preview.grand_total)}</p></div>
            <div className="min-w-0"><p className="text-xs text-on-surface-variant">Net sales</p><p className="mt-1 break-words font-medium">{money(preview.net_total)}</p></div>
            <div><p className="text-xs text-on-surface-variant">Invoices</p><p className="mt-1 font-medium">{preview.invoice_count ?? "Unavailable"}</p></div>
          </section>
          {cashOperations && <section className="order-none space-y-3 border-b border-outline-variant pb-4 md:order-2"><h2 className="font-semibold">Cash operations</h2>{cashOperations}</section>}
          <div className="grid gap-5 md:order-1 md:grid-cols-2 md:gap-8">
            <section><h2 className="mb-3 font-semibold">Payment activity</h2><dl className="space-y-3">
              <StatementRow label="Checkout collections" value={money(activity?.sales_collected)} />
              <StatementRow label="Old invoice payments" value={money(activity?.outstanding_invoice_payments)} />
              <StatementRow label="Customer advances" value={money(activity?.customer_advances)} />
              <StatementRow label="Cash received" value={money(activity?.cash_received)} total />
            </dl></section>
            <OverviewSection title="Credit activity" summary={money(activity?.credit_outstanding)}>
              <dl className="space-y-3">
                <StatementRow label="Credit sales" value={money(activity?.credit_sales)} />
                <StatementRow label="Credit outstanding" value={money(activity?.credit_outstanding)} />
                <StatementRow label="Credits reconciled" value={money(activity?.reconciled_existing_credits)} />
              </dl>
              <p className="mt-3 text-xs text-on-surface-variant">Credit sales count as sales; only deposits count as collections. Reconciled credits are allocations, not new receipts.</p>
            </OverviewSection>
          </div>
          <div className="md:order-3"><OverviewSection title="Sales in this shift" summary={String(preview.invoice_count ?? "Unavailable")}>
            {invoices.length ? <>
              <table className="hidden w-full table-fixed text-left text-sm md:table">
                <thead className="text-xs text-on-surface-variant"><tr>{["Invoice", "Customer", "Date & time", "Grand total"].map((label, i) => <th key={label} className={`border-b border-outline-variant py-2 pr-3 font-medium ${i === 3 ? "text-right" : ""}`}>{label}</th>)}</tr></thead>
                <tbody>{invoices.map(invoice => <tr key={invoice.doctype + invoice.name} className="border-b border-outline-variant last:border-0">
                  <td className="break-words py-3 pr-3 font-medium">{invoice.name}{invoice.is_return ? " (Return)" : ""}</td>
                  <td className="break-words py-3 pr-3">{invoice.customer || "—"}</td>
                  <td className="py-3 pr-3 text-on-surface-variant">{shiftDateTime(invoice.posting_date, invoice.posting_time)}</td>
                  <td className="break-words py-3 text-right font-medium tabular-nums">{money(invoice.grand_total)}</td>
                </tr>)}</tbody>
              </table>
              <div className="divide-y divide-outline-variant md:hidden">{invoices.map(invoice => <div key={invoice.doctype + invoice.name} className="flex flex-wrap justify-between gap-2 py-3 text-sm">
                <div className="min-w-0 flex-1"><p className="break-words font-medium">{invoice.customer || "—"}</p><p className="break-all text-xs text-on-surface-variant">{invoice.name}{invoice.is_return ? " · Return" : ""}</p><p className="mt-1 text-xs text-on-surface-variant">{shiftDateTime(invoice.posting_date, invoice.posting_time)}</p></div>
                <p className="max-w-[50%] break-words text-right font-semibold tabular-nums">{money(invoice.grand_total)}</p>
              </div>)}</div>
            </> : <p className="text-sm text-on-surface-variant">No submitted invoices in this shift yet.</p>}
          </OverviewSection></div>
        </>}
      </div>
    </div>
    {preview && <footer className="shrink-0 border-t border-outline-variant bg-surface p-3 md:hidden">{close}</footer>}
  </div>;
}

function StatementRow({ label, value, total = false }: { label: string; value: string; total?: boolean }) {
  return <div className={`flex flex-wrap justify-between gap-x-4 gap-y-1 text-sm ${total ? "border-t border-outline-variant pt-3 font-semibold" : ""}`}><dt className={total ? "" : "text-on-surface-variant"}>{label}</dt><dd className="ml-auto text-right tabular-nums">{value}</dd></div>;
}

function OverviewSection({ title, summary, children }: { title: string; summary: string; children: ReactNode }) {
  const [open, setOpen] = useState(false);
  const id = useId();
  return <section className="border-t border-outline-variant pt-3 md:border-0 md:pt-0">
    <button type="button" aria-expanded={open} aria-controls={id} onClick={() => setOpen(!open)} className="flex min-h-11 w-full items-center justify-between gap-3 text-left md:hidden">
      <span className="font-semibold">{title}</span><span className="ml-auto text-right text-sm tabular-nums">{summary}</span><ChevronDown className={`size-4 shrink-0 ${open ? "rotate-180" : ""}`} aria-hidden />
    </button>
    <h2 className="mb-3 hidden font-semibold md:block">{title}</h2>
    <div id={id} className={open ? "pt-3 md:pt-0" : "hidden md:block"}>{children}</div>
  </section>;
}

function shiftDateTime(date: string, time?: string) {
  const match = /^(\d{4})-(\d{2})-(\d{2})/.exec(date || "");
  const day = match ? `${match[3]}/${match[2]}/${match[1]}` : date || "—";
  return time ? `${day} · ${time.split(".")[0].slice(0, 5)}` : day;
}
