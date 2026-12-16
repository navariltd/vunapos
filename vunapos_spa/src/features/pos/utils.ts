import type { BootstrapData, CustomerDTO, InvoiceDTO, ItemDTO } from "./types";

export function isCatalogueItemOutOfStock(item: ItemDTO) {
	return (
		!item.is_qsr && !item.has_variants && !item.is_product_bundle &&
		Boolean(item.is_stock_item ?? true) && !item.allow_negative_stock &&
		item.actual_qty !== undefined && Number(item.actual_qty || 0) <= 0
	);
}

function formatQuantity(value: number) {
	return new Intl.NumberFormat(undefined, { maximumFractionDigits: 3 }).format(value);
}

export function formatCurrency(value?: number | null, currency?: string, precision = 2) {
	const amount = Number(value || 0);
	try {
		return new Intl.NumberFormat(undefined, {
			style: currency ? "currency" : "decimal",
			currency: currency || undefined,
			minimumFractionDigits: precision,
			maximumFractionDigits: precision,
		}).format(amount);
	} catch {
		return amount.toFixed(precision);
	}
}

export function getInvoiceTotal(invoice?: InvoiceDTO | null) {
	return invoice?.totals?.rounded_total || invoice?.totals?.grand_total || 0;
}

export function normalizeDefaultCustomer(bootstrap?: BootstrapData | null): CustomerDTO | null {
	const customer = bootstrap?.default_customer;
	if (!customer) {
		return null;
	}
	if (typeof customer === "string") {
		return {
			customer,
			customer_name: customer,
		};
	}
	return customer;
}

export function getPaymentModes(bootstrap?: BootstrapData | null) {
	return bootstrap?.modes_of_payment || bootstrap?.mode_of_payments || [];
}

const compactStock = new Intl.NumberFormat(undefined, { notation: "compact", maximumFractionDigits: 1 });

export function formatAvailableStock(item: Pick<ItemDTO, "actual_qty" | "stock_uom" | "sales_uom" | "uom" | "conversion_factor">, compact = false) {
  const display = (qty: number) => compact && Math.abs(qty) >= 10000 ? compactStock.format(qty) : formatQuantity(qty);
	if (item.actual_qty === undefined || item.actual_qty === null) return "";
	const stockQty = Number(item.actual_qty || 0);
	const stockUom = item.stock_uom || "units";
	const salesUom = item.sales_uom || item.uom;
	const conversionFactor = Number(item.conversion_factor || 1);
	if (!salesUom || salesUom === stockUom || conversionFactor <= 1) {
		return `${display(stockQty)} ${stockUom}`;
	}
	const salesQty = Number((stockQty / conversionFactor).toFixed(3));
	return `${display(salesQty)} ${salesUom}`;
}

export function formatStockBalanceTooltip(item: Pick<ItemDTO, "actual_qty" | "stock_uom" | "sales_uom" | "uom" | "conversion_factor">) {
	if (item.actual_qty === undefined || item.actual_qty === null) return "";
	const stockQty = Number(item.actual_qty || 0);
	const stockUom = item.stock_uom || "units";
	const salesUom = item.sales_uom || item.uom;
	const conversionFactor = Number(item.conversion_factor || 1);
	if (!salesUom || salesUom === stockUom || conversionFactor <= 1) {
		return `Stock balance: ${formatQuantity(stockQty)} ${stockUom}`;
	}
	const salesQty = Number((stockQty / conversionFactor).toFixed(3));
	return `Stock balance: ${formatQuantity(stockQty)} ${stockUom} (${formatQuantity(salesQty)} ${salesUom})`;
}

export function statusBadgeClass(value: string, workflow = false) {
	if (workflow) return "bg-primary-container text-on-primary-container";
	if (["Paid", "Completed", "Submitted"].includes(value)) {
		return "bg-secondary-container text-on-secondary-container";
	}
	if (["Cancelled", "Overdue", "Credit Note"].includes(value)) {
		return "bg-error-container text-on-error-container";
	}
	if ([
		"Draft",
		"Unpaid",
		"Partly Paid",
		"Pending",
		"Awaiting Payment",
		"To Deliver and Bill",
		"To Deliver",
		"To Bill",
		"On Hold",
	].includes(value)) {
		return "bg-tertiary-container text-on-tertiary-container";
	}
	return "bg-surface-container-high text-on-surface";
}
