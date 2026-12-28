import { create } from "zustand";
import { notifyRetailStockCommitted } from "../retailStockEvents";

import type {
	CustomerDTO,
	HeldInvoiceDTO,
	InvoiceDTO,
	InvoiceItemDTO,
	ItemBatchesDTO,
	ItemDTO,
	PaymentInput,
	PrintPayload,
} from "../types";
import { assembleInvoice, type AssembledInvoice, type ItemTaxRow } from "../../../lib/invoiceEngine";
import { itemTaxTemplateRepository } from "../../../lib/repositories/itemTaxTemplateRepository";
import { itemRepository } from "../../../lib/repositories/itemRepository";
import { profileRepository } from "../../../lib/repositories/profileRepository";
import { taxTemplateRepository } from "../../../lib/repositories/taxTemplateRepository";
import { resolveTaxSettings } from "../../../lib/taxSettings";
import { useRuntimeCacheStore } from "../../../lib/stores/runtimeCacheStore";
import {
	addItem,
	checkoutInvoice,
	clearInvoice,
	createAndSubmitInvoice,
	createAndSubmitSalesOrder,
	createInvoiceFromCart,
	getItemBatches,
	getItemDetails,
	getStockBalances,
	getCheckoutItems,
	getInvoice,
	resolveBarcode,
	searchItems,
	holdInvoice,
	listHeldInvoices,
	previewInvoice,
	removeItem,
	restoreInvoice,
	updateInvoiceFromCart,
	updateItem,
	type FrappeCall,
} from "../../../services/vunaApi";

// Mutating actions take a CartApi of plain functions as their last argument instead of
// calling useFrappePostCall directly (that hook must run inside a component) - keeps
// this store's business logic testable with zero React/SDK involvement.
export type CartApi = {
	addItem: FrappeCall;
	getItemDetails: FrappeCall;
	getStockBalances: FrappeCall;
	getCheckoutItems: FrappeCall;
	getInvoice?: FrappeCall;
	searchItems: FrappeCall;
	resolveBarcode: FrappeCall;
	getItemBatches: FrappeCall;
	updateItem: FrappeCall;
	removeItem: FrappeCall;
	clearInvoice: FrappeCall;
	createInvoiceFromCart: FrappeCall;
	previewInvoice: FrappeCall;
	createAndSubmitInvoice: FrappeCall;
	createAndSubmitSalesOrder: FrappeCall;
	checkoutInvoice: FrappeCall;
	holdInvoice: FrappeCall;
	listHeldInvoices: FrappeCall;
	restoreInvoice: FrappeCall;
	updateInvoiceFromCart: FrappeCall;
	renderInvoice: FrappeCall;
};

// ---- pure helpers (ported unchanged from the old usePOSInvoice.ts - zero window/React dependency) ----

function isLocalCart(invoice?: InvoiceDTO | null) {
	return Boolean(invoice?.is_local);
}

let nextCartLineId = 1;

function createCartLineId(item: Pick<InvoiceItemDTO, "item_code" | "uom" | "stock_uom" | "conversion_factor">) {
	const uom = item.uom || item.stock_uom || "";
	return `${item.item_code}::${uom}::${Number(item.conversion_factor || 1)}::${nextCartLineId++}`;
}

export function getCartLineId(item: InvoiceItemDTO) {
	return item.cart_line_id || item.row_name;
}

function isCartLine(item: InvoiceItemDTO, lineId: string) {
	// UI callers use cart_line_id. Keep row_name as a compatibility fallback for
	// existing integrations and server-backed rows that predate client line IDs.
	return getCartLineId(item) === lineId || item.row_name === lineId;
}

// A brand-new local cart that has not yet been materialized as a server draft.
export function isUnsyncedLocalCart(invoice?: InvoiceDTO | null): boolean {
	return isLocalCart(invoice) && !invoice?.source_invoice_doctype;
}

function getLocalCartSource(invoice?: InvoiceDTO | null) {
	if (!invoice?.source_invoice_doctype || !invoice.source_invoice_name) {
		return undefined;
	}

	return {
		doctype: invoice.source_invoice_doctype,
		name: invoice.source_invoice_name,
	};
}

function cartItemPayload(item: InvoiceItemDTO) {
	return {
		item_code: item.item_code,
		qty: item.qty,
		uom: item.uom,
		conversion_factor: item.conversion_factor,
		batch_allocations: item.batch_allocations?.map((allocation) => ({
			batch_no: allocation.batch_no,
			qty: allocation.qty,
		})),
		serial_allocations: item.serial_allocations,
		item_note: item.item_note,
		pricing_override: item.pricing_override,
	};
}

function cartItemsPayload(items: InvoiceItemDTO[]) {
	return items.filter((item) => !item.is_free_item).map(cartItemPayload);
}

function validateManualBatchAllocations(items: InvoiceItemDTO[]) {
	for (const item of items) {
		if (item.has_serial_no) {
			const required = item.qty * Number(item.conversion_factor || 1);
			const serials = item.serial_allocations || [];
			if (!Number.isInteger(required) || required <= 0) {
				throw new Error(`${item.item_name} requires a whole-number stock quantity for serial selection.`);
			}
			// An empty selection delegates to ERPNext's configured automatic outward
			// bundle allocation. A partially entered manual selection must still be complete.
			if (!serials.length) continue;
			if (serials.length !== required || new Set(serials.map((row) => row.serial_no)).size !== required) {
				throw new Error(`Select exactly ${required} unique serial numbers for ${item.item_name}.`);
			}
			continue;
		}
		const allocations = item.batch_allocations || [];
		if (!allocations.length) continue;
		const batchNumbers = new Set<string>();
		let allocated = 0;
		for (const allocation of allocations) {
			if (!allocation.batch_no || !Number.isFinite(allocation.qty) || allocation.qty <= 0) {
				throw new Error(`Invalid batch allocation for ${item.item_name}.`);
			}
			if (batchNumbers.has(allocation.batch_no)) {
				throw new Error(`Batch ${allocation.batch_no} is allocated more than once for ${item.item_name}.`);
			}
			batchNumbers.add(allocation.batch_no);
			allocated += allocation.qty;
		}
		const stockQty = item.qty * Number(item.conversion_factor || 1);
		if (Math.abs(allocated - stockQty) > 0.000001) {
			throw new Error(`Batch allocation for ${item.item_name} must equal the quantity of ${stockQty} stock units.`);
		}
	}
}

function clearIncompleteSerialAllocation(item: InvoiceItemDTO): InvoiceItemDTO {
	if (!item.has_serial_no || !item.serial_allocations?.length) return item;
	const required = item.qty * Number(item.conversion_factor || 1);
	const uniqueSerials = new Set(item.serial_allocations.map((row) => row.serial_no));
	if (
		Number.isInteger(required)
		&& item.serial_allocations.length === required
		&& uniqueSerials.size === required
	) {
		return item;
	}
	return {
		...item,
		batch_no: null,
		serial_and_batch_bundle: null,
		batch_allocations: [],
		serial_allocations: [],
	};
}

// Converts a held draft being restored into the local-cart shape for editing. Must NOT
// zero/recompute totals here: they stay ground truth until the cashier edits the cart
// (previewLocalCart then recomputes). CheckoutDialog pre-fills the payment amount from
// this total, so dropping tax here would make the payment fall short and checkout fail
// with a totals mismatch.
function invoiceToLocalCart(invoice: InvoiceDTO): InvoiceDTO {
	return {
		...invoice,
		doctype: "VunaPOS Cart",
		is_local: true,
		source_invoice_doctype: invoice.doctype,
		source_invoice_name: invoice.name,
		items: invoice.items.map((item) => ({
			...item,
			cart_line_id: item.cart_line_id || item.row_name || createCartLineId(item),
			pricing_override: item.pricing_override ?? pricingOverrideFromSavedItem(item),
		})),
	};
}

function pricingOverrideFromSavedItem(item: InvoiceItemDTO): InvoiceItemDTO["pricing_override"] {
	if (Number(item.discount_percentage || 0) > 0) {
		return { type: "discount_percentage", value: Number(item.discount_percentage) };
	}
	if (Number(item.discount_amount || 0) > 0) {
		return { type: "discount_amount", value: Number(item.discount_amount) };
	}
	if (item.price_list_rate != null && Number(item.rate) !== Number(item.price_list_rate)) {
		return { type: "rate", value: Number(item.rate) };
	}
	return undefined;
}

function preservePricingOverrides(invoice: InvoiceDTO, sourceItems: InvoiceItemDTO[]): InvoiceDTO {
	const unmatchedSourceIndexes = new Set(sourceItems.map((_, index) => index));
	return {
		...invoice,
		items: invoice.items.map((item) => {
			const exactIndex = sourceItems.findIndex((candidate, index) =>
				unmatchedSourceIndexes.has(index)
				&& candidate.item_code === item.item_code
				&& Boolean(candidate.is_free_item) === Boolean(item.is_free_item)
				&& (candidate.uom || candidate.stock_uom) === (item.uom || item.stock_uom)
				&& Number(candidate.conversion_factor || 1) === Number(item.conversion_factor || 1),
			);
			const sourceIndex = exactIndex >= 0 ? exactIndex : sourceItems.findIndex((candidate, index) =>
				unmatchedSourceIndexes.has(index) && candidate.item_code === item.item_code
				&& Boolean(candidate.is_free_item) === Boolean(item.is_free_item),
			);
			const source = sourceIndex >= 0 ? sourceItems[sourceIndex] : undefined;
			if (sourceIndex >= 0) unmatchedSourceIndexes.delete(sourceIndex);
			return {
				...item,
				cart_line_id: source?.cart_line_id || item.cart_line_id || item.row_name || createCartLineId(item),
				uoms: source?.uoms || item.uoms,
				barcode: source?.barcode || item.barcode,
				item_tax: source?.item_tax ?? item.item_tax,
				item_note: source?.item_note ?? item.item_note,
				pricing_rules: source?.pricing_rules ?? item.pricing_rules,
				pricing_override_audit: source?.pricing_override_audit ?? item.pricing_override_audit,
				pricing_override_by: source?.pricing_override_by ?? item.pricing_override_by,
				pricing_override: source?.pricing_override ?? pricingOverrideFromSavedItem(item),
			};
		}),
	};
}

function localizePreviewInvoice(
	preview: InvoiceDTO,
	localItems: InvoiceItemDTO[],
	selectedCustomer?: CustomerDTO | null,
	sourceInvoice?: Pick<InvoiceDTO, "doctype" | "name">,
) {
	const unmatchedLocalIndexes = new Set(localItems.map((_, index) => index));
	const metadataFor = (item: InvoiceItemDTO) => {
		const matchingIndex = localItems.findIndex((candidate, index) =>
			unmatchedLocalIndexes.has(index)
			&& candidate.item_code === item.item_code
			&& Boolean(candidate.is_free_item) === Boolean(item.is_free_item)
			&& (candidate.uom || candidate.stock_uom) === (item.uom || item.stock_uom)
			&& Number(candidate.conversion_factor || 1) === Number(item.conversion_factor || 1),
		);
		const fallbackIndex = matchingIndex >= 0 ? matchingIndex : localItems.findIndex((candidate, index) =>
			unmatchedLocalIndexes.has(index) && candidate.item_code === item.item_code
			&& Boolean(candidate.is_free_item) === Boolean(item.is_free_item),
		);
		if (fallbackIndex < 0) return undefined;
		unmatchedLocalIndexes.delete(fallbackIndex);
		return localItems[fallbackIndex];
	};
	const usedRowNames = new Set<string>();
	const usedCartLineIds = new Set<string>();
	const localizedItems = preview.items.map((item, index) => {
		const metadata = metadataFor(item);
		const preferredRowName = metadata?.row_name || item.row_name;
		const uomIdentity = `${item.item_code}::${item.uom || item.stock_uom || ""}::${Number(item.conversion_factor || 1)}`;
		let rowName = preferredRowName || uomIdentity;
		// ERPNext can return the item code (or the same child-row name) for more
		// than one UOM line in a preview. Never let that collapse two cart rows
		// into one update target: quantity mutations are keyed by row_name.
		if (usedRowNames.has(rowName)) rowName = `${uomIdentity}::${index}`;
		usedRowNames.add(rowName);
		let cartLineId = metadata?.cart_line_id || createCartLineId(item);
		if (usedCartLineIds.has(cartLineId)) cartLineId = createCartLineId(item);
		usedCartLineIds.add(cartLineId);
		return {
			...item,
			row_name: rowName,
			cart_line_id: cartLineId,
			actual_qty: metadata?.actual_qty,
			is_stock_item: metadata?.is_stock_item,
			allow_negative_stock: metadata?.allow_negative_stock,
			has_batch_no: metadata?.has_batch_no,
			has_serial_no: metadata?.has_serial_no,
			warehouse: metadata?.warehouse,
			item_tax: metadata?.item_tax,
		};
	});
	return {
		...preview,
		name: sourceInvoice?.name || "Not invoiced yet",
		is_local: true,
		source_invoice_doctype: sourceInvoice?.doctype,
		source_invoice_name: sourceInvoice?.name,
		customer: selectedCustomer?.customer || preview.customer,
		customer_name: selectedCustomer?.customer_name || preview.customer_name,
		items: localizedItems,
	};
}

// Display metadata (item_name, description, uom) is merged back from sourceItems since
// the Invoice Engine's own output only carries item_code/qty/rate/amount.
function assembledToInvoiceDTO(
	assembled: AssembledInvoice,
	sourceItems: InvoiceItemDTO[],
	sourceInvoice?: Pick<InvoiceDTO, "doctype" | "name">,
): InvoiceDTO {
	// The local engine maps cart rows in order; item/UOM lookup would reuse
	// the first duplicate's identity and pricing metadata for every copy.
	return {
		doctype: sourceInvoice?.doctype || "Sales Invoice",
		name: sourceInvoice?.name || "Not invoiced yet",
		docstatus: 0,
		items: assembled.items.map((item, index) => {
			const meta = sourceItems[index];
			return {
				row_name: meta?.row_name || item.item_code,
				cart_line_id: meta?.cart_line_id || createCartLineId({
					item_code: item.item_code,
					uom: item.uom || meta?.uom,
					stock_uom: meta?.stock_uom,
					conversion_factor: item.conversion_factor || meta?.conversion_factor,
				}),
				item_code: item.item_code,
				item_name: meta?.item_name || item.item_code,
				description: meta?.description,
				qty: item.qty,
				uom: item.uom || meta?.uom,
				stock_uom: meta?.stock_uom,
				conversion_factor: item.conversion_factor || meta?.conversion_factor,
				uoms: meta?.uoms,
				rate: item.rate,
				price_list_rate: meta?.price_list_rate ?? meta?.rate ?? item.rate,
				discount_percentage: item.discount_percentage,
				discount_amount: item.discount_amount,
				amount: item.amount,
				actual_qty: meta?.actual_qty,
				is_stock_item: meta?.is_stock_item,
				allow_negative_stock: meta?.allow_negative_stock,
				has_batch_no: meta?.has_batch_no,
				has_serial_no: meta?.has_serial_no,
				warehouse: meta?.warehouse,
				batch_no: meta?.batch_no,
				serial_and_batch_bundle: meta?.serial_and_batch_bundle,
				batch_allocations: meta?.batch_allocations,
				serial_allocations: meta?.serial_allocations,
				barcode: meta?.barcode,
				item_note: meta?.item_note,
				pricing_rules: meta?.pricing_rules,
				catalogue_pricing_rule: meta?.catalogue_pricing_rule,
				pricing_override_audit: meta?.pricing_override_audit,
				pricing_override_by: meta?.pricing_override_by,
				pricing_override: item.pricing_override ?? meta?.pricing_override,
				// Required: the next previewLocalCart round-trip reads item_tax_template back
				// off this output as its source items - omitting it silently zeroes item tax.
				item_tax_template: meta?.item_tax_template,
				item_tax: meta?.item_tax,
			};
		}),
		taxes: assembled.taxes.map((row) => ({
			account_head: row.account_head,
			description: row.description,
			charge_type: row.charge_type,
			rate: row.rate,
			tax_amount: row.tax_amount,
			total: row.total,
			included_in_print_rate: row.included_in_print_rate,
		})),
		totals: {
			net_total: assembled.totals.net_total,
			total_taxes_and_charges: assembled.totals.total_taxes_and_charges,
			grand_total: assembled.totals.grand_total,
			rounded_total: assembled.totals.rounded_total,
		},
	};
}

async function assembleLocalCart(items: InvoiceItemDTO[]): Promise<AssembledInvoice> {
	const profile = await profileRepository.getActive();
	const taxTemplate = profile?.taxes_and_charges
		? await taxTemplateRepository.getByName(profile.taxes_and_charges)
		: undefined;

	const itemTaxTemplateByCode = new Map(
		items.filter((row) => row.item_tax_template).map((row) => [row.item_code, row.item_tax_template as string]),
	);
	const itemTaxRowsByTemplate = new Map<string, ItemTaxRow[]>();
	for (const templateName of new Set(itemTaxTemplateByCode.values())) {
		const template = await itemTaxTemplateRepository.getByName(templateName);
		if (template) {
			itemTaxRowsByTemplate.set(templateName, template.taxes);
		}
	}

	const taxSettings = await resolveTaxSettings();
	const profileTaxByAccount = new Map(
		(taxTemplate?.taxes ?? []).map((row) => [row.account_head, row]),
	);
	// Every override replaces the previous one. Never use the already-discounted
	// selling rate as the base or sequential edits will compound discounts.
	const cart = items.map(row => ({ item_code: row.item_code, qty: row.qty, uom: row.uom,
		conversion_factor: row.conversion_factor, pricing_override: row.pricing_override }));
	const rateByLine = new Map<object, number>(items.map((row, index) => [
		cart[index],
		Number(
			row.catalogue_pricing_rule?.preview_qty === row.qty
				? row.catalogue_pricing_rule.rate
				: row.price_list_rate ?? row.rate ?? 0,
		),
	]));
	return assembleInvoice({
		cart,
		priceResolver: (_code, line) => line ? rateByLine.get(line) : undefined,
		taxRows: taxTemplate?.taxes ?? [],
		itemTaxResolver: (code) => {
			const templateName = itemTaxTemplateByCode.get(code);
			return templateName
				? itemTaxRowsByTemplate.get(templateName)?.map((row) => ({
					...row,
					included_in_print_rate: profileTaxByAccount.has(row.account_head)
						? Boolean(profileTaxByAccount.get(row.account_head)?.included_in_print_rate)
						: Boolean(profile?.item_prices_include_tax),
				}))
				: undefined;
		},
		taxSettings,
		roundingSettings: profile ? {
			currencyPrecision: profile.currency_precision,
			disableRoundedTotal: profile.disable_rounded_total,
			smallestCurrencyFractionValue: profile.smallest_currency_fraction_value,
			roundingMethod: profile.rounding_method,
		} : undefined,
	});
}

function itemToCartRow(item: ItemDTO, qty = 1): InvoiceItemDTO {
	const rate = Number(item.rate || 0);
	const tracking = item.scan_tracking;
	const conversionFactor = Number(item.conversion_factor || 1);
	const uom = item.uom || item.stock_uom;
	return {
		// Local rows need a stable identity before ERPNext assigns a child-row name.
		// Include the UOM so the same item can be sold in separate UOM rows without
		// quantity edits targeting both rows.
		row_name: `${item.item_code}::${uom || ""}::${conversionFactor}`,
		cart_line_id: createCartLineId({
			item_code: item.item_code,
			uom,
			stock_uom: item.stock_uom,
			conversion_factor: conversionFactor,
		}),
		item_code: item.item_code,
		item_name: item.item_name,
		description: item.description,
		qty,
		uom,
		stock_uom: item.stock_uom,
		conversion_factor: conversionFactor,
		uoms: item.uoms,
		rate,
		price_list_rate: Number(item.price_list_rate ?? rate),
		amount: rate * qty,
		actual_qty: item.actual_qty,
		is_stock_item: item.is_stock_item,
		allow_negative_stock: item.allow_negative_stock,
		has_batch_no: item.has_batch_no,
		has_serial_no: item.has_serial_no,
		barcode: item.barcode,
		batch_allocations: tracking?.type === "batch" && tracking.batch_no
			? [{ batch_no: tracking.batch_no, qty: qty * conversionFactor, available_qty: tracking.available_qty }]
			: [],
		serial_allocations: tracking?.type === "serial" && tracking.serial_no
			? [{ serial_no: tracking.serial_no, batch_no: tracking.batch_no ?? null }]
			: [],
		item_tax_template: item.item_tax_template,
		item_tax: item.item_tax,
		catalogue_pricing_rule: item.pricing_rule,
	};
}

function mergeScannedTracking(row: InvoiceItemDTO, item: ItemDTO): InvoiceItemDTO {
	const tracking = item.scan_tracking;
	if (!tracking) return updateLocalQty(row, row.qty + 1);
	const qty = row.qty + 1;
	if (tracking.type === "serial" && tracking.serial_no) {
		if (row.serial_allocations?.some((allocation) => allocation.serial_no === tracking.serial_no)) {
			throw new Error(`Serial number ${tracking.serial_no} has already been scanned.`);
		}
		return {
			...row,
			qty,
			amount: Number(row.rate || 0) * qty,
			serial_allocations: [...(row.serial_allocations || []), {
				serial_no: tracking.serial_no,
				batch_no: tracking.batch_no,
			}],
		};
	}
	if (tracking.type === "batch" && tracking.batch_no) {
		const allocations = [...(row.batch_allocations || [])];
		const existing = allocations.find((allocation) => allocation.batch_no === tracking.batch_no);
		const conversionFactor = Number(item.conversion_factor || 1);
		if (existing) existing.qty += conversionFactor;
		else allocations.push({ batch_no: tracking.batch_no, qty: conversionFactor, available_qty: tracking.available_qty });
		return { ...row, qty, amount: Number(row.rate || 0) * qty, batch_allocations: allocations };
	}
	return updateLocalQty(row, qty);
}

function updateLocalQty(row: InvoiceItemDTO, qty: number): InvoiceItemDTO {
	return {
		...row,
		qty,
		amount: Number(row.rate || 0) * qty,
		...(qty !== row.qty ? {
			// Batch and serial allocations describe an exact stock quantity. Once that
			// quantity changes, retaining an old partial selection prevents the server
			// from applying its configured automatic outward allocation.
			batch_no: null,
			serial_and_batch_bundle: null,
			batch_allocations: [],
			serial_allocations: [],
		} : {}),
	};
}

function allowsNegativeStock(item: ItemDTO | InvoiceItemDTO) {
	return Boolean(item.allow_negative_stock);
}

function selectAvailableInitialUom(item: ItemDTO): { item: ItemDTO; notice?: string } {
	const requestedUom = item.uom || item.stock_uom;
	const requestedFactor = Number(item.conversion_factor || 1);
	const available = Number(item.actual_qty);
	if (
		!isStockControlled(item)
		|| allowsNegativeStock(item)
		|| !Number.isFinite(available)
		|| !item.stock_uom
		|| !requestedUom
		|| requestedUom === item.stock_uom
		|| requestedFactor <= 1
		|| available >= requestedFactor
		|| available < 1
	) {
		return { item };
	}

	const stockUomRate = item.uoms?.find((row) => row.uom === item.stock_uom)?.rate;
	const rate = stockUomRate == null
		? Number(item.rate || 0) / requestedFactor
		: Number(stockUomRate);
	const priceListRate = item.uoms?.find((row) => row.uom === item.stock_uom)?.rate ?? rate;
	return {
		item: {
			...item,
			uom: item.stock_uom,
			conversion_factor: 1,
			rate,
			price_list_rate: Number(priceListRate),
		},
		notice: `Only ${available} ${item.stock_uom} available; 1 ${requestedUom} requires ${requestedFactor} ${item.stock_uom}. Added as ${item.stock_uom}.`,
	};
}

function isStockControlled(item: ItemDTO) {
	return item.is_stock_item === undefined || Boolean(item.is_stock_item);
}

function validateAvailableQty(item: ItemDTO | InvoiceItemDTO, qty: number, stockQtyOverride?: number) {
	if ("is_stock_item" in item && item.is_stock_item !== undefined && !item.is_stock_item) {
		return;
	}

	if (allowsNegativeStock(item) || item.actual_qty === undefined || item.actual_qty === null) {
		return;
	}

	const stockQty = stockQtyOverride ?? (qty * Number(("conversion_factor" in item && item.conversion_factor) || 1));
	if (stockQty > Number(item.actual_qty || 0)) {
		throw new Error(`Insufficient stock for ${item.item_name}. Available quantity is ${item.actual_qty}.`);
	}
}

function validateAggregateAvailableQty(items: InvoiceItemDTO[], itemCode: string, targetLineId?: string) {
	const matchingItems = items.filter((item) => item.item_code === itemCode && !item.is_free_item);
	const stockItem = matchingItems.find((item) =>
		item.is_stock_item !== 0
		&& item.is_stock_item !== false
		&& item.actual_qty !== undefined
		&& item.actual_qty !== null,
	);
	if (!stockItem || allowsNegativeStock(stockItem)) return;

	const requestedStockQty = matchingItems.reduce(
		(total, item) => total + Number(item.qty || 0) * Number(item.conversion_factor || 1),
		0,
	);
	const availableStockQty = Number(stockItem.actual_qty || 0);
	if (requestedStockQty > availableStockQty + 0.000001) {
		const formatQty = (value: number) => new Intl.NumberFormat(undefined, {
			maximumFractionDigits: 6,
		}).format(value);
		const stockUom = stockItem.stock_uom || "stock units";
		const targetItem = targetLineId
			? matchingItems.find((item) => isCartLine(item, targetLineId))
			: undefined;
		if (targetItem) {
			const targetFactor = Number(targetItem.conversion_factor || 1);
			const targetStockQty = Number(targetItem.qty || 0) * targetFactor;
			const allocatedElsewhere = Math.max(0, requestedStockQty - targetStockQty);
			const maximumTargetQty = Math.max(0, (availableStockQty - allocatedElsewhere) / targetFactor);
			const targetUom = targetItem.uom || targetItem.stock_uom || "units";
			if (allocatedElsewhere > 0.000001) {
				const otherRows = matchingItems.filter((item) => getCartLineId(item) !== getCartLineId(targetItem));
				const allocationSource = otherRows.length === 1
					? `The ${otherRows[0].uom || otherRows[0].stock_uom || "other UOM"} row`
					: "The other UOM rows";
				throw new Error(
					`You can enter up to ${formatQty(maximumTargetQty)} ${targetUom} on this row. ${allocationSource} already uses ${formatQty(allocatedElsewhere)} of the ${formatQty(availableStockQty)} ${stockUom} available.`,
				);
			}
			throw new Error(
				`Only ${formatQty(maximumTargetQty)} ${targetUom} is available for ${stockItem.item_name}.`,
			);
		}
		throw new Error(
			`Insufficient stock for ${stockItem.item_name}. The cart requires ${formatQty(requestedStockQty)} ${stockUom}, but only ${formatQty(availableStockQty)} ${stockUom} is available.`,
		);
	}
}

function itemRateForUom(
	item: {
		uoms?: Array<{ uom: string; rate?: number | null }>;
		rate?: number | null;
		price_list_rate?: number | null;
		stock_uom?: string;
	},
	uom?: string,
	conversionFactor = 1,
): number {
	const configured = uom && item.uoms?.find((row) => row.uom === uom)?.rate;
	if (configured != null) return Number(configured);
	const rate = Number(item.rate ?? item.price_list_rate ?? 0);
	return uom && uom !== item.stock_uom ? rate * conversionFactor : rate;
}

function hasPricingOverride(item: InvoiceItemDTO): boolean {
	return Boolean(item.pricing_override || pricingOverrideFromSavedItem(item));
}

async function refreshAndValidateStock(
	invoice: InvoiceDTO,
	posProfile: string | undefined,
	customer: string | undefined,
	priceList: string | undefined,
	api: CartApi,
): Promise<InvoiceDTO> {
	const requestedByCode = new Map<string, number>();
	for (const item of invoice.items) {
		requestedByCode.set(item.item_code, (requestedByCode.get(item.item_code) || 0) + item.qty * Number(item.conversion_factor || 1));
	}

	const freshByCode = new Map<string, ItemDTO>();
	const codes = [...requestedByCode.keys()];
	for (let i = 0; i < codes.length; i += 200) {
		const rows = await getCheckoutItems(api.getCheckoutItems, {
			pos_profile: posProfile, customer, price_list: priceList, item_codes: codes.slice(i, i + 200),
		});
		for (const fresh of rows) freshByCode.set(fresh.item_code, fresh);
	}
	for (const [code, qty] of requestedByCode) {
		const fresh = freshByCode.get(code);
		if (!fresh) throw new Error(`Could not verify stock for ${code}. Retry checkout.`);
		validateAvailableQty(fresh, qty, qty);
	}

	return {
		...invoice,
		items: invoice.items.map((item) => {
			const fresh = freshByCode.get(item.item_code);
			return fresh
				? {
					...item,
					...(hasPricingOverride(item) ? {} : {
						rate: itemRateForUom(fresh, item.uom, Number(item.conversion_factor || 1)),
						price_list_rate: itemRateForUom(fresh, item.uom, Number(item.conversion_factor || 1)),
					}),
					actual_qty: fresh.actual_qty,
					allow_negative_stock: fresh.allow_negative_stock,
					is_stock_item: fresh.is_stock_item,
				}
				: item;
		}),
	};
}

// Serialize post-sale snapshots so an older sale cannot overwrite newer stock.
let pendingStockRefresh = Promise.resolve();
export function refreshSoldItemStock(codes: string[], profile: string | undefined, api: Pick<CartApi, "getStockBalances">) {
	if (!profile) return;
	pendingStockRefresh = pendingStockRefresh.then(async () => {
		if (useCartStore.getState().posProfile !== profile) return;
		const sold = new Set(codes);
		const catalogue = await itemRepository.getAll();
		const affected = new Set(sold);
		for (const item of catalogue) {
			if (sold.has(item.item_code)) {
				for (const component of item.bundle_items ?? []) affected.add(component.item_code);
			}
		}
		// Refresh visible components and sibling bundles without requesting restricted ingredients.
		for (const item of catalogue) {
			if (affected.has(item.item_code) || item.bundle_items?.some(row => affected.has(row.item_code))) {
				sold.add(item.item_code);
			}
		}
		codes = [...sold];
		for (let i = 0; i < codes.length; i += 200) {
			if (useCartStore.getState().posProfile !== profile) return;
			const quantities = await getStockBalances(api.getStockBalances, profile, codes.slice(i, i + 200));
			if (useCartStore.getState().posProfile !== profile) return;
			await Promise.all(Object.entries(quantities).map(([code, qty]) => itemRepository.updateActualQty(code, qty)));
		}
		useRuntimeCacheStore.getState().touch();
		notifyRetailStockCommitted(profile, codes);
	}).catch(error => console.error("Failed to refresh sold item stock", error));
}

// ---- store ----

export type CartState = {
	invoice: InvoiceDTO | null;
	heldInvoices: HeldInvoiceDTO[];
	isMutating: boolean;
	isHeldLoading: boolean;
	error: string | null;
	posProfile: string | undefined;
	defaultCustomer: CustomerDTO | null;
	// undefined = "use defaultCustomer", null = "explicitly cleared", value = "chosen" -
	// preserved exactly from the old POSHomePage-local tri-state (not redesigned).
	selectedCustomerOverride: CustomerDTO | null | undefined;
	selectedPriceList: string | undefined;
	transactionOrderType: "Sales Invoice" | "Sales Order";
	newItemPosition: "Top" | "Bottom";
};

export function getActiveCustomer(
	state: Pick<CartState, "selectedCustomerOverride" | "defaultCustomer">,
): CustomerDTO | null {
	return state.selectedCustomerOverride === undefined ? state.defaultCustomer : state.selectedCustomerOverride;
}

export type SubmitCartResult = { invoice: InvoiceDTO; printPayload: PrintPayload | null; renderBrowserReceipt?: boolean };

type CartActions = {
	setCheckoutPreviewContext: (context: unknown) => void;
	invalidateCheckoutPreview: () => void;
	setPosProfile: (posProfile: string | undefined) => void;
	setNewItemPosition: (position: "Top" | "Bottom" | undefined) => void;
	setDefaultCustomer: (customer: CustomerDTO | null) => void;
	setSelectedCustomer: (customer: CustomerDTO | null | undefined) => void;
	setTransactionOrderType: (orderType: "Sales Invoice" | "Sales Order") => void;
	addCartItem: (item: ItemDTO, api: CartApi) => Promise<string | undefined>;
	duplicateCartItem: (lineId: string, api: CartApi) => Promise<void>;
	scanBarcode: (barcode: string, api: CartApi) => Promise<ItemDTO>;
	updateCartItemQty: (rowName: string, qty: number, api: CartApi) => Promise<void>;
	updateCartItemUom: (rowName: string, uom: string, conversionFactor: number, api: CartApi) => Promise<void>;
	updateCartItemSerialAllocations: (rowName: string, allocations: InvoiceItemDTO["serial_allocations"], api: CartApi) => Promise<void>;
	updateCartItemPricing: (rowName: string, pricingOverride: InvoiceItemDTO["pricing_override"], api: CartApi) => Promise<void>;
	updateCartItemNote: (rowName: string, note: string, api: CartApi) => Promise<void>;
	updateCartItemBatchAllocations: (
		rowName: string,
		allocations: InvoiceItemDTO["batch_allocations"],
		api: CartApi,
	) => Promise<void>;
	loadItemBatches: (
		itemCode: string,
		warehouse: string,
		isOnline: boolean,
		api: CartApi,
	) => Promise<ItemBatchesDTO>;
	removeCartItem: (rowName: string, api: CartApi, managerPinToken?: string) => Promise<void>;
	listHeld: (api: CartApi) => Promise<HeldInvoiceDTO[]>;
	/** Unconditional - the confirm-before-clearing dialog is a UI concern that lives
	 * at the call site (POSHomePage), not here (no Node equivalent to window.confirm). */
	clearCart: (api: CartApi, managerPinToken?: string) => Promise<void>;
	validateCart: (
		api: CartApi,
		invoiceDoctype?: "Sales Invoice" | "Sales Order",
		signal?: AbortSignal,
	) => Promise<InvoiceDTO | null>;
	previewLoyaltyRedemption: (loyaltyPoints: number, api: CartApi) => Promise<InvoiceDTO | null>;
	refreshCartConfiguration: (api: CartApi) => Promise<InvoiceDTO | null>;
	refreshCustomerPricing: (customer: CustomerDTO | null | undefined, api: CartApi) => Promise<InvoiceDTO | null>;
	refreshPriceListPricing: (priceList: string | undefined, api: CartApi) => Promise<InvoiceDTO | null>;
	prepareGatewayPayment: (api: CartApi, orderType?: "Sales Invoice" | "Sales Order") => Promise<InvoiceDTO | null>;
	submitCart: (
		payments: PaymentInput[],
		printFormat: string | null | undefined,
		idempotencyKey: string | undefined,
		api: CartApi,
		isOnline?: boolean,
		isCreditSale?: boolean,
		dueDate?: string,
		loyaltyPoints?: number,
		taxId?: string,
		shippingAddressName?: string,
		checkoutFields?: Record<string, string | number | boolean | null>,
		orderType?: "Sales Invoice" | "Sales Order",
		salesperson?: string,
		salespersonToken?: string,
	) => Promise<SubmitCartResult | null>;
	holdCart: (api: CartApi, orderType?: "Sales Invoice" | "Sales Order", taxId?: string) => Promise<InvoiceDTO | null>;
	restoreHeldInvoice: (heldInvoice: HeldInvoiceDTO, api: CartApi) => Promise<InvoiceDTO>;
	editDraftInvoice: (invoiceDoctype: string, invoiceName: string, api: CartApi) => Promise<InvoiceDTO>;
};

export type CartStore = CartState & CartActions;

export const useCartStore = create<CartStore>((set, get) => {
	let localAddQueue = Promise.resolve();
	let localCartRevision = 0;
	let localPreviewTimer: ReturnType<typeof setTimeout> | undefined;
	let pricingRefreshRevision = 0;
	const pricingPreviewCache = new Map<string, { expiresAt: number; invoice: InvoiceDTO }>();
	const previewApiIds = new WeakMap<object, number>();
	let nextPreviewApiId = 1;

	type PreviewParams = Parameters<typeof previewInvoice>[1];
	const activePreviews = new Map<string, Promise<InvoiceDTO>>();
	let checkoutPreviewContext: unknown;
	let previewGeneration = 0;
	let previewRequestRevision = 0;
	let confirmedPreview: { key: string; startedAt: number; invoice: InvoiceDTO } | undefined;
	function invalidateCheckoutPreview() {
		++previewGeneration;
		++localCartRevision;
		confirmedPreview = undefined;
		pricingPreviewCache.clear();
	}
	function pricingPreviewKey(params: PreviewParams, api: CartApi) {
		const apiFunction = api.previewInvoice as unknown as object;
		let apiId = previewApiIds.get(apiFunction);
		if (!apiId) {
			apiId = nextPreviewApiId++;
			previewApiIds.set(apiFunction, apiId);
		}
		return JSON.stringify([previewGeneration, apiId, params]);
	}

	function previewParams(items: InvoiceItemDTO[], invoice?: InvoiceDTO | null, doctype?: string): PreviewParams {
		return {
			pos_profile: get().posProfile,
			customer: getActiveCustomer(get())?.customer || invoice?.customer,
			invoice_doctype: getLocalCartSource(invoice)?.doctype || doctype ||
				(isLocalCart(invoice) ? get().transactionOrderType : invoice?.doctype),
			price_list: get().selectedPriceList,
			items: cartItemsPayload(items),
			loyalty_points: invoice?.loyalty_points || undefined,
		};
	}

	function livePreview(api: CartApi, params: PreviewParams) {
		const key = pricingPreviewKey(params, api);
		const running = activePreviews.get(key);
		if (running) return running;
		const generation = previewGeneration;
		const requestRevision = ++previewRequestRevision;
		const startedAt = Date.now();
		confirmedPreview = undefined;
		const request = previewInvoice(api.previewInvoice, params).then((invoice) => {
			if (generation === previewGeneration && requestRevision === previewRequestRevision && checkoutPreviewContext) {
				confirmedPreview = { key, startedAt, invoice };
			}
			return invoice;
		}).finally(() => activePreviews.delete(key));
		activePreviews.set(key, request);
		return request;
	}

	async function runMutation<T>(mutation: () => Promise<T>): Promise<T> {
		set({ isMutating: true, error: null });
		try {
			return await mutation();
		} catch (err) {
			console.error(err);
			set({ error: err instanceof Error ? err.message : "Invoice action failed" });
			throw err;
		} finally {
			set({ isMutating: false });
		}
	}

	async function previewLocalCart(items: InvoiceItemDTO[], currentInvoice?: InvoiceDTO | null): Promise<InvoiceDTO> {
		const sourceInvoice = getLocalCartSource(currentInvoice);
		// Local Invoice Engine, not a server round trip (I3/G3) - pricing/tax feedback
		// while building a cart is instant and works with zero network availability.
		const assembled = await assembleLocalCart(items);
		const preview = {
			...assembledToInvoiceDTO(assembled, items, sourceInvoice),
			// The local invoice engine does not resolve price lists itself. Preserve
			// the selected list so the next add/preview cannot fall back to the POS
			// profile default.
			selling_price_list: currentInvoice?.selling_price_list,
		};
		return localizePreviewInvoice(preview, items, getActiveCustomer(get()), sourceInvoice);
	}

	async function previewCartWithPricingRules(
		items: InvoiceItemDTO[],
		currentInvoice: InvoiceDTO | null | undefined,
		api: CartApi,
	): Promise<InvoiceDTO> {
		const selectedCustomer = getActiveCustomer(get());
		const customer = selectedCustomer?.customer || currentInvoice?.customer;
		if (!customer) {
			return previewLocalCart(items, currentInvoice);
		}
		const sourceInvoice = getLocalCartSource(currentInvoice);
		// Undefined deliberately asks ERPNext to resolve its normal hierarchy:
		// Customer → Customer Group → POS Profile → Selling Settings. A value here
		// exists only when the cashier explicitly chose a list for this cart.
		const authoritative = await livePreview(api, previewParams(items, currentInvoice));
		return localizePreviewInvoice(authoritative, items, selectedCustomer, sourceInvoice);
	}

	function scheduleBackgroundPricing(
		nextItems: InvoiceItemDTO[],
		optimistic: InvoiceDTO,
		api: CartApi,
		revision: number,
	) {
		if (!getActiveCustomer(get())) return;
		if (localPreviewTimer) clearTimeout(localPreviewTimer);
		localPreviewTimer = setTimeout(() => {
			const latestInvoice = get().invoice;
			if (revision !== localCartRevision || latestInvoice !== optimistic) return;
			const cacheKey = JSON.stringify([pricingPreviewKey(previewParams(nextItems, optimistic), api), getLocalCartSource(optimistic)]);
			const cached = pricingPreviewCache.get(cacheKey);
			if (cached && cached.expiresAt > Date.now()) {
				if (revision === localCartRevision && get().invoice === optimistic) {
					set({ invoice: cached.invoice });
				}
				return;
			}
			void previewCartWithPricingRules(nextItems, optimistic, api)
				.then((authoritative) => {
					pricingPreviewCache.set(cacheKey, {
						expiresAt: Date.now() + 5000,
						invoice: authoritative,
					});
					if (pricingPreviewCache.size > 50) {
						pricingPreviewCache.delete(pricingPreviewCache.keys().next().value as string);
					}
					if (revision === localCartRevision && get().invoice === optimistic) {
						set({ invoice: authoritative });
					}
				})
				.catch((error) => console.error("Unable to refresh cart pricing", error));
		}, 120);
	}

	async function applyOptimisticLocalCart(
		nextItems: InvoiceItemDTO[],
		currentInvoice: InvoiceDTO | null,
		api: CartApi,
	) {
		// `selectedPriceList` is the explicit transaction override. Do not derive a
		// fallback here: ERPNext is the authority for the default hierarchy.
		const selectedPriceList = get().selectedPriceList;
		// Publish the changed rows before the asynchronous local tax/total pass so
		// serial and batch selections are immediately visible to Hold and Checkout.
		const pendingInvoice: InvoiceDTO = currentInvoice
			? {
				...currentInvoice,
				items: nextItems,
				// Keep local previews on the cashier's explicitly selected list. This
				// prevents a restored/default invoice price list from winning over a
				// newly selected list when the next item is added.
				selling_price_list: selectedPriceList,
			}
			: {
				doctype: "Sales Invoice",
				name: "Not invoiced yet",
				docstatus: 0,
				items: nextItems,
				selling_price_list: selectedPriceList,
				totals: {},
			};
		set({ invoice: pendingInvoice, error: null });
		const optimistic = await previewLocalCart(nextItems, pendingInvoice);
		const revision = ++localCartRevision;
		if (get().invoice === pendingInvoice) set({ invoice: optimistic, error: null });
		// Existing workflow Sales Orders are already server-priced. Defer their
		// complete repricing until checkout so local additions do not call the
		// invoice-only preview endpoint with a Sales Order doctype.
		if (optimistic.source_invoice_doctype !== "Sales Order") {
			scheduleBackgroundPricing(nextItems, optimistic, api, revision);
		}
		return optimistic;
	}

	async function syncLocalCartToSource(cart: InvoiceDTO, api: CartApi) {
		if (!cart.source_invoice_doctype || !cart.source_invoice_name) {
			return null;
		}

		const selectedCustomer = getActiveCustomer(get());
		return updateInvoiceFromCart(api.updateInvoiceFromCart, {
			invoice_doctype: cart.source_invoice_doctype,
			invoice_name: cart.source_invoice_name,
			customer: selectedCustomer?.customer || cart.customer,
			price_list: get().selectedPriceList,
			items: cartItemsPayload(cart.items),
			loyalty_points: cart.loyalty_points || undefined,
		});
	}

	async function prepareGatewayPayment(
		api: CartApi,
		orderType: "Sales Invoice" | "Sales Order" = get().transactionOrderType,
	): Promise<InvoiceDTO | null> {
		const invoice = get().invoice;
		if (!invoice?.items?.length) return null;
		if (invoice.source_invoice_doctype && invoice.source_invoice_name) return invoice;
		if (!isLocalCart(invoice)) return invoice;

		const selectedCustomer = getActiveCustomer(get());
		const draft = await runMutation(() => createInvoiceFromCart(api.createInvoiceFromCart, {
			pos_profile: get().posProfile,
			customer: selectedCustomer?.customer || invoice.customer,
			price_list: get().selectedPriceList || invoice.selling_price_list,
			items: cartItemsPayload(invoice.items),
			loyalty_points: invoice.loyalty_points || undefined,
			invoice_doctype: orderType === "Sales Order" ? "Sales Order" : "Sales Invoice",
		}));
		const materialized = {
			...draft,
			is_local: true,
			source_invoice_doctype: draft.doctype,
			source_invoice_name: draft.name,
		};
		set({ invoice: materialized });
		return materialized;
	}

	async function restoreDefaultCataloguePricing(api: CartApi) {
		try {
			const pricedItems = await searchItems(api.searchItems, {
				pos_profile: get().posProfile,
				customer: getActiveCustomer(get())?.customer,
				limit: 500,
			});
			await itemRepository.replaceAll(pricedItems);
			useRuntimeCacheStore.getState().touch();
		} catch (error) {
			// Do not report a completed transaction as failed if only this refresh fails.
			console.error("Unable to restore the default price list", error);
		}
	}

	return {
		invalidateCheckoutPreview,
		setCheckoutPreviewContext: (context) => {
			if (context !== checkoutPreviewContext) {
				invalidateCheckoutPreview();
				checkoutPreviewContext = context;
			}
		},
		invoice: null,
		heldInvoices: [],
		isMutating: false,
		isHeldLoading: false,
		error: null,
		posProfile: undefined,
		defaultCustomer: null,
		selectedCustomerOverride: undefined,
		selectedPriceList: undefined,
		transactionOrderType: "Sales Invoice",
		newItemPosition: "Top",

		setPosProfile: (posProfile) => {
			if (posProfile !== get().posProfile) invalidateCheckoutPreview();
			set({ posProfile });
		},
		setNewItemPosition: (position) => set({ newItemPosition: position === "Bottom" ? "Bottom" : "Top" }),
		setDefaultCustomer: (defaultCustomer) => {
			if (defaultCustomer !== get().defaultCustomer) invalidateCheckoutPreview();
			set({ defaultCustomer });
		},
		setSelectedCustomer: (selectedCustomerOverride) => {
			if (selectedCustomerOverride !== get().selectedCustomerOverride) invalidateCheckoutPreview();
			set({ selectedCustomerOverride });
		},
		setTransactionOrderType: (transactionOrderType) => {
			if (transactionOrderType !== get().transactionOrderType) invalidateCheckoutPreview();
			set({ transactionOrderType });
		},

	addCartItem: async (item, api) => {
			const startedAt = typeof performance !== "undefined" ? performance.now() : 0;
			const initialUom = get().transactionOrderType === "Sales Order"
				? { item }
				: selectAvailableInitialUom(item);
			const itemForCart = initialUom.item;
			if (isStockControlled(itemForCart) && get().transactionOrderType !== "Sales Order") {
				validateAvailableQty(itemForCart, 1);
			}

			const invoice = get().invoice;
			if (!invoice || isLocalCart(invoice) || invoice.docstatus !== 0) {
				// Serialize local additions so rapid clicks cannot read the same stale
				// cart before the previous optimistic update has been applied.
				localAddQueue = localAddQueue.catch(() => undefined).then(async () => {
					const currentInvoice = get().invoice;
					const currentItems = currentInvoice && isLocalCart(currentInvoice) && currentInvoice.docstatus === 0
						? currentInvoice.items
						: [];
					const itemUom = itemForCart.uom || itemForCart.stock_uom;
					const itemConversionFactor = Number(itemForCart.conversion_factor || 1);
					const existingItem = currentItems.find((row) =>
						row.item_code === itemForCart.item_code
						&& !row.is_free_item
						&& (row.uom || row.stock_uom) === itemUom
						&& Number(row.conversion_factor || 1) === itemConversionFactor,
					);
					const nextItems = existingItem
						? currentItems.map((row) => {
							if (row === existingItem) {
								return mergeScannedTracking(row, itemForCart);
							}
							return row;
						})
						: get().newItemPosition === "Top"
							? [itemToCartRow(itemForCart), ...currentItems]
							: [...currentItems, itemToCartRow(itemForCart)];
					if (get().transactionOrderType !== "Sales Order") {
						const changedItem = nextItems.find((row) =>
							row.item_code === itemForCart.item_code
							&& (row.uom || row.stock_uom) === itemUom
							&& Number(row.conversion_factor || 1) === itemConversionFactor,
						);
						validateAggregateAvailableQty(
							nextItems,
							itemForCart.item_code,
							changedItem ? getCartLineId(changedItem) : undefined,
						);
					}

					await applyOptimisticLocalCart(nextItems, currentInvoice, api);
				}).catch((error) => {
					set({ error: error instanceof Error ? error.message : "Failed to add item" });
					throw error;
				});
				await localAddQueue;
				if (import.meta.env.DEV && startedAt) {
					console.debug("[VunaPOS] item added", {
						itemCode: item.item_code,
						milliseconds: Math.round(performance.now() - startedAt),
					});
				}
				return initialUom.notice;
			}

			const updatedInvoice = await runMutation(() =>
				addItem(api.addItem, {
					invoice_doctype: invoice.doctype,
					invoice_name: invoice.name,
					item_code: itemForCart.item_code,
					qty: 1,
				}),
			);
			set({ invoice: updatedInvoice });
			return initialUom.notice;
		},

		duplicateCartItem: async (lineId, api) => {
			const invoice = get().invoice;
			if (!invoice) return;
			const sourceIndex = invoice.items.findIndex((item) => isCartLine(item, lineId));
			if (sourceIndex < 0) return;
			const source = invoice.items[sourceIndex];
			if (source.is_free_item) throw new Error("Promotional free items cannot be duplicated.");
			const uom = source.uom || source.stock_uom;
			const conversionFactor = Number(source.conversion_factor || 1);

			const oldFactor = Number(source.conversion_factor || 1);
			const stockRate = Number(source.price_list_rate ?? source.rate) / oldFactor;
			const configuredRate = source.uoms?.find((row) => row.uom === uom)?.rate;
			const rate = configuredRate == null ? stockRate * conversionFactor : Number(configuredRate);
			const duplicateId = createCartLineId(source);
			const newItem: InvoiceItemDTO = {
				...source,
				row_name: duplicateId,
				cart_line_id: duplicateId,
				qty: 1,
				uom,
				conversion_factor: conversionFactor,
				rate,
				price_list_rate: rate,
				amount: rate,
				discount_percentage: 0,
				discount_amount: 0,
				pricing_rules: null,
				catalogue_pricing_rule: undefined,
				pricing_override: undefined,
				pricing_override_audit: null,
				pricing_override_by: null,
				item_note: null,
				batch_no: null,
				serial_and_batch_bundle: null,
				batch_allocations: [],
				serial_allocations: [],
			};
			const nextItems = get().newItemPosition === "Top"
				? [newItem, ...invoice.items]
				: [...invoice.items, newItem];
			if (get().transactionOrderType !== "Sales Order") {
				validateAggregateAvailableQty(nextItems, source.item_code, getCartLineId(newItem));
			}

			if (isLocalCart(invoice)) {
				await applyOptimisticLocalCart(nextItems, invoice, api);
				return;
			}
			const updated = await runMutation(() => updateInvoiceFromCart(api.updateInvoiceFromCart, {
				invoice_doctype: invoice.doctype,
				invoice_name: invoice.name,
				customer: invoice.customer,
				price_list: get().selectedPriceList,
				items: cartItemsPayload(nextItems),
			}));
			set({ invoice: preservePricingOverrides(updated, nextItems) });
		},

		scanBarcode: async (barcode, api) => {
			const value = barcode.trim();
			if (!value) throw new Error("A barcode is required.");
			const state = get();
			const customer = getActiveCustomer(state);
			const item = await runMutation(() => resolveBarcode(api.resolveBarcode, {
				barcode: value,
				pos_profile: state.posProfile,
				customer: customer?.customer,
				price_list: state.selectedPriceList,
			}));
			await get().addCartItem(item, api);
			return item;
		},

		updateCartItemQty: async (lineId, qty, api) => {
			const invoice = get().invoice;
			if (!invoice) {
				return;
			}

			if (isLocalCart(invoice)) {
				const nextItems =
					qty <= 0
						? invoice.items.filter((row) => !isCartLine(row, lineId))
						: invoice.items.map((row) => {
							if (isCartLine(row, lineId)) {
								return updateLocalQty(row, qty);
							}
							return row;
						});
				if (qty > 0 && get().transactionOrderType !== "Sales Order") {
					const changedItem = nextItems.find((item) => isCartLine(item, lineId));
					if (changedItem) validateAggregateAvailableQty(nextItems, changedItem.item_code, lineId);
				}
				if (!nextItems.length) {
					set({ invoice: null });
					return;
				}
				await applyOptimisticLocalCart(nextItems, invoice, api);
				return;
			}
			const targetItem = invoice.items.find((item) => isCartLine(item, lineId));
			if (!targetItem) return;
			if (qty > 0 && get().transactionOrderType !== "Sales Order") {
				const nextItems = invoice.items.map((item) =>
					isCartLine(item, lineId) ? updateLocalQty(item, qty) : item,
				);
				validateAggregateAvailableQty(nextItems, targetItem.item_code, lineId);
			}

			if (qty <= 0) {
				const updatedInvoice = await runMutation(() =>
					removeItem(api.removeItem, {
						invoice_doctype: invoice.doctype,
						invoice_name: invoice.name,
						row_name: targetItem.row_name,
					}),
				);
				set({ invoice: updatedInvoice });
				return;
			}

			const updatedInvoice = await runMutation(() =>
				updateItem(api.updateItem, {
					invoice_doctype: invoice.doctype,
					invoice_name: invoice.name,
					row_name: targetItem.row_name,
					qty,
				}),
			);
			set({ invoice: updatedInvoice });
		},

		updateCartItemPricing: async (lineId, pricingOverride, api) => {
			const invoice = get().invoice;
			if (!invoice) return;
			const targetItem = invoice.items.find((item) => isCartLine(item, lineId));
			const nextItems = invoice.items.map((item) =>
				isCartLine(item, lineId) ? { ...item, pricing_override: pricingOverride } : item,
			);
			const profile = await profileRepository.getActive();
			const isDeliveryCharge = Boolean(
				targetItem?.item_code &&
				profile?.allow_delivery_charge_change &&
				profile.delivery_charge_item === targetItem.item_code,
			);
			if (pricingOverride?.type === "rate" && !profile?.allow_rate_change && !isDeliveryCharge) {
				throw new Error("Rate changes are not allowed for this POS Profile.");
			}
			if (pricingOverride?.type.startsWith("discount") && !profile?.allow_discount_change) {
				throw new Error("Discount changes are not allowed for this POS Profile.");
			}
			if (isLocalCart(invoice)) {
				await applyOptimisticLocalCart(nextItems, invoice, api);
				return;
			}
			const updatedInvoice = await runMutation(() =>
				updateInvoiceFromCart(api.updateInvoiceFromCart, {
					invoice_doctype: invoice.doctype,
					invoice_name: invoice.name,
					customer: invoice.customer,
					price_list: get().selectedPriceList,
					items: cartItemsPayload(nextItems),
				}),
			);
			set({ invoice: preservePricingOverrides(updatedInvoice, nextItems) });
		},

		updateCartItemNote: async (lineId, note, api) => {
			const invoice = get().invoice;
			if (!invoice) return;
			const cleanNote = note.trim();
			if (cleanNote.length > 500) throw new Error("Item notes cannot exceed 500 characters.");
			const nextItems = invoice.items.map((item) =>
				isCartLine(item, lineId) ? { ...item, item_note: cleanNote || null } : item,
			);
			if (isLocalCart(invoice)) {
				await applyOptimisticLocalCart(nextItems, invoice, api);
				return;
			}
			const updated = await runMutation(() => updateInvoiceFromCart(api.updateInvoiceFromCart, {
					invoice_doctype: invoice.doctype,
					invoice_name: invoice.name,
					customer: invoice.customer,
					price_list: get().selectedPriceList,
					items: cartItemsPayload(nextItems),
				}));
			set({ invoice: preservePricingOverrides(updated, nextItems) });
		},

		updateCartItemUom: async (lineId, uom, conversionFactor, api) => {
			const invoice = get().invoice;
			if (!invoice || !(conversionFactor > 0)) return;
			const nextItems = invoice.items.map((item) => {
				if (!isCartLine(item, lineId)) return item;
				const oldFactor = Number(item.conversion_factor || 1);
				const stockRate = Number(item.price_list_rate ?? item.rate) / oldFactor;
				const configuredRate = item.uoms?.find((row) => row.uom === uom)?.rate;
				const rate = configuredRate == null ? stockRate * conversionFactor : Number(configuredRate);
				return {
					...item, uom, conversion_factor: conversionFactor, rate, price_list_rate: rate,
					pricing_override: undefined, batch_allocations: [], serial_allocations: []
				};
			});
			if (get().transactionOrderType !== "Sales Order") {
				const changedItem = nextItems.find((item) => isCartLine(item, lineId));
				if (changedItem) validateAggregateAvailableQty(nextItems, changedItem.item_code, lineId);
			}
			if (isLocalCart(invoice)) {
				await applyOptimisticLocalCart(nextItems, invoice, api);
				return;
			}
			const updated = await runMutation(() => updateInvoiceFromCart(api.updateInvoiceFromCart, {
					invoice_doctype: invoice.doctype, invoice_name: invoice.name, customer: invoice.customer,
					price_list: get().selectedPriceList,
					items: cartItemsPayload(nextItems),
				}));
			set({ invoice: updated });
		},

		updateCartItemSerialAllocations: async (lineId, allocations, api) => {
			const invoice = get().invoice;
			if (!invoice) return;
			const nextItems = invoice.items.map((item) => isCartLine(item, lineId)
				? { ...item, serial_allocations: allocations || [] } : item);
			if (isLocalCart(invoice)) {
				// Store the selected serials before recalculating the preview. This closes the
				// gap where Hold could run after the checkbox changed but before the preview
				// promise updated the cart, incorrectly observing no serial allocation.
				await applyOptimisticLocalCart(nextItems, invoice, api);
				return;
			}
			const updated = await runMutation(() => updateInvoiceFromCart(api.updateInvoiceFromCart, {
				invoice_doctype: invoice.doctype, invoice_name: invoice.name, customer: invoice.customer,
				price_list: get().selectedPriceList,
				items: cartItemsPayload(nextItems),
			}));
			set({ invoice: updated });
		},

		updateCartItemBatchAllocations: async (lineId, allocations, api) => {
			const invoice = get().invoice;
			if (!invoice) return;
			const nextItems = invoice.items.map((item) =>
				isCartLine(item, lineId) ? { ...item, batch_allocations: allocations || [] } : item,
			);
			if (get().transactionOrderType !== "Sales Order" && invoice.source_invoice_doctype !== "Sales Order") {
				validateManualBatchAllocations(nextItems);
			}
			if (isLocalCart(invoice)) {
				await applyOptimisticLocalCart(nextItems, invoice, api);
				return;
			}
			const updatedInvoice = await runMutation(() =>
				updateInvoiceFromCart(api.updateInvoiceFromCart, {
					invoice_doctype: invoice.doctype,
					invoice_name: invoice.name,
					customer: invoice.customer,
					price_list: get().selectedPriceList,
					items: cartItemsPayload(nextItems),
				}),
			);
			set({ invoice: preservePricingOverrides(updatedInvoice, nextItems) });
		},

		loadItemBatches: async (itemCode, warehouse, isOnline, api) => {
			const posProfile = get().posProfile;
			if (!posProfile || !warehouse) throw new Error("A POS Profile and warehouse are required to load batches.");
			if (!isOnline) throw new Error("Connect to the server to load current batch availability.");
			const fresh = await getItemBatches(api.getItemBatches, {
				item_code: itemCode,
				warehouse,
				pos_profile: posProfile,
			});
			return { ...fresh, verified_at: new Date().toISOString() };
		},

		removeCartItem: async (lineId, api, managerPinToken) => {
			const invoice = get().invoice;
			if (!invoice) {
				return;
			}

			if (isLocalCart(invoice)) {
				const nextItems = invoice.items.filter((row) => !isCartLine(row, lineId));
				if (!nextItems.length) {
					set({ invoice: null });
					return;
				}
				await applyOptimisticLocalCart(nextItems, invoice, api);
				return;
			}
			const targetItem = invoice.items.find((item) => isCartLine(item, lineId));
			if (!targetItem) return;

			const updatedInvoice = await runMutation(() =>
				removeItem(api.removeItem, {
					invoice_doctype: invoice.doctype,
					invoice_name: invoice.name,
					row_name: targetItem.row_name,
					manager_pin_token: managerPinToken,
				}),
			);
			set({ invoice: updatedInvoice });
		},

		listHeld: async (api) => {
			set({ isHeldLoading: true, error: null });
			try {
				const rows = await listHeldInvoices(api.listHeldInvoices, {
					pos_profile: get().posProfile,
					limit: 20,
				});
				set({ heldInvoices: rows });
				return rows;
			} catch (err) {
				console.error(err);
				set({ error: err instanceof Error ? err.message : "Failed to load held invoices" });
				throw err;
			} finally {
				set({ isHeldLoading: false });
			}
		},

		clearCart: async (api, managerPinToken) => {
			invalidateCheckoutPreview();
			const invoice = get().invoice;
			if (!invoice?.items?.length) {
				set({ invoice: null, selectedPriceList: undefined });
				await restoreDefaultCataloguePricing(api);
				return;
			}

			if (isLocalCart(invoice)) {
				if (invoice.source_invoice_doctype && invoice.source_invoice_name) {
					await runMutation(() =>
						clearInvoice(api.clearInvoice, {
							manager_pin_token: managerPinToken,
							invoice_doctype: invoice.source_invoice_doctype || "",
							invoice_name: invoice.source_invoice_name || "",
						}),
					);
					await get().listHeld(api);
				}
				set({ invoice: null, selectedPriceList: undefined });
				await restoreDefaultCataloguePricing(api);
				return;
			}

			const updatedInvoice = await runMutation(() =>
				clearInvoice(api.clearInvoice, {
					manager_pin_token: managerPinToken,
					invoice_doctype: invoice.doctype,
					invoice_name: invoice.name,
				}),
			);
			set({ invoice: updatedInvoice.items.length ? updatedInvoice : null, selectedPriceList: undefined });
			await restoreDefaultCataloguePricing(api);
		},

		validateCart: async (api, invoiceDoctype, signal) => {
			if (signal?.aborted) return null;
			const invoice = get().invoice;
			if (!invoice?.items?.length) return null;
			const items = invoice.items.map(clearIncompleteSerialAllocation);
			const selectedCustomer = getActiveCustomer(get());
			const sourceInvoice = getLocalCartSource(invoice);
			if (localPreviewTimer) clearTimeout(localPreviewTimer);
			++localCartRevision; // The foreground request now owns applying the result.
			const params = previewParams(items, invoice, invoiceDoctype);
			const generation = previewGeneration;
			const age = confirmedPreview ? Date.now() - confirmedPreview.startedAt : Infinity;
			// Reuse only to open checkout, never for explicit refreshes or final submission.
			// Reuse is tied to exact cart/session inputs, not elapsed time. Payment
			// initiation and submission remain server-validated; drafts revalidate.
			const recent = signal && checkoutPreviewContext && !sourceInvoice && isLocalCart(invoice) && !get().error && !get().isMutating &&
				age >= 0 && confirmedPreview?.key === pricingPreviewKey(params, api)
				? confirmedPreview.invoice : undefined;
			// The cancellable dialog owns its loading/error state. Once dismissed, its
			// pending HTTP response must not lock or otherwise change the next cart.
			const authoritative = recent ?? (signal
				? await livePreview(api, params)
				: await runMutation(() => livePreview(api, params)));
			if (signal?.aborted) return null;
			if (generation !== previewGeneration || get().invoice !== invoice || get().posProfile !== params.pos_profile ||
				get().selectedPriceList !== params.price_list || getActiveCustomer(get())?.customer !== selectedCustomer?.customer) {
				throw new Error("The cart changed during validation. Review it and retry.");
			}
			const validated = localizePreviewInvoice(
				authoritative,
				items,
				selectedCustomer,
				sourceInvoice,
			);
			set({ invoice: validated });
			return validated;
		},

		previewLoyaltyRedemption: async (loyaltyPoints, api) => {
			const invoice = get().invoice;
			if (!invoice?.items?.length) return null;
			invalidateCheckoutPreview();
			const generation = previewGeneration;
			const items = invoice.items.map(clearIncompleteSerialAllocation);
			const selectedCustomer = getActiveCustomer(get());
			const sourceInvoice = getLocalCartSource(invoice);
			const authoritative = await runMutation(() => previewInvoice(api.previewInvoice, {
				pos_profile: get().posProfile,
				customer: selectedCustomer?.customer || invoice.customer,
				invoice_doctype: sourceInvoice?.doctype || invoice.doctype,
				price_list: get().selectedPriceList,
				items: cartItemsPayload(items),
				loyalty_points: loyaltyPoints || undefined,
			}));
			if (generation !== previewGeneration || get().invoice !== invoice) {
				throw new Error("The cart changed during validation. Review it and retry.");
			}
			const validated = localizePreviewInvoice(authoritative, items, selectedCustomer, sourceInvoice);
			set({ invoice: validated });
			return validated;
		},

		refreshCartConfiguration: async (api) => {
			invalidateCheckoutPreview();
			const invoice = get().invoice;
			if (!invoice?.items.length) return null;
			const selectedCustomer = getActiveCustomer(get());
			const customer = selectedCustomer?.customer || invoice.customer;
			const priceList = get().selectedPriceList;
			// The local row is useful for offline rendering, but it can contain an old
			// Item Price. Ask ERPNext for the current rate when a refresh is requested;
			// retain the local row if the request is temporarily unavailable.
			const catalogueItems = await Promise.all(invoice.items.map(async (item) => {
				const cached = await itemRepository.getByCode(item.item_code);
				try {
					return await getItemDetails(api.getItemDetails, {
						item_code: item.item_code,
						pos_profile: get().posProfile,
						customer,
						price_list: priceList,
					});
				} catch {
					return cached;
				}
			}));
			const refreshedItems = invoice.items.map((item, index) => {
				const catalogueItem = catalogueItems[index];
				if (!catalogueItem) return item;
				const conversionFactor = Number(item.conversion_factor || 1);
				const priceListRate = itemRateForUom(catalogueItem, item.uom, conversionFactor);
				return {
					...item,
					...(hasPricingOverride(item) ? {} : { rate: priceListRate }),
					price_list_rate: priceListRate,
					actual_qty: catalogueItem.actual_qty ?? undefined,
					allow_negative_stock: catalogueItem.allow_negative_stock,
					has_batch_no: catalogueItem.has_batch_no,
					has_serial_no: catalogueItem.has_serial_no,
					item_tax_template: catalogueItem.item_tax_template,
					item_tax: catalogueItem.item_tax ?? undefined,
					uoms: catalogueItem.uoms,
					catalogue_pricing_rule: catalogueItem.pricing_rule,
				};
			});
			if (!customer) {
				// A cashier may build a cart before choosing a customer. Configuration
				// refreshes must still work, so recalculate that cart from the freshly
				// hydrated catalogue and defer customer validation until checkout.
				const refreshed = await runMutation(() => previewCartWithPricingRules(refreshedItems, invoice, api));
				set({ invoice: refreshed });
				return refreshed;
			}

			const validated = await get().validateCart(api);
			if (!validated) return null;
			const refreshed = {
				...validated,
				items: validated.items.map((item, index) => {
					const catalogueItem = catalogueItems[index];
					return catalogueItem ? {
						...item,
						actual_qty: catalogueItem.actual_qty ?? undefined,
						allow_negative_stock: catalogueItem.allow_negative_stock,
						has_batch_no: catalogueItem.has_batch_no,
						has_serial_no: catalogueItem.has_serial_no,
						item_tax_template: catalogueItem.item_tax_template,
						item_tax: catalogueItem.item_tax ?? undefined,
						uoms: catalogueItem.uoms,
						catalogue_pricing_rule: catalogueItem.pricing_rule,
					} : item;
				}),
			};
			set({ invoice: refreshed });
			return refreshed;
		},

		refreshCustomerPricing: async (customer, api) => {
			invalidateCheckoutPreview();
			const refreshRevision = ++pricingRefreshRevision;
			// An explicit cart price-list choice is stronger than customer defaults.
			// Keep it while the customer catalogue is refreshed; ERPNext will resolve
			// customer/group/profile/Selling Settings only when no override exists.
			const selectedPriceList = get().selectedPriceList;
			const requestedCustomer = (customer === undefined ? get().defaultCustomer : customer)?.customer;
			const pricedItems = await runMutation(() => searchItems(api.searchItems, {
				pos_profile: get().posProfile,
				customer: requestedCustomer,
				...(selectedPriceList ? { price_list: selectedPriceList } : {}),
				limit: 500,
			}));
			// Ignore a response that completed after the cashier selected another customer.
			// A manual price-list selection may complete while this customer refresh
			// is in flight. Never let the older response replace the newer list.
			if (
				refreshRevision !== pricingRefreshRevision
				|| getActiveCustomer(get())?.customer !== requestedCustomer
				|| get().selectedPriceList !== selectedPriceList
			) return get().invoice;
			await itemRepository.replaceAll(pricedItems);
			useRuntimeCacheStore.getState().touch();
			const currentInvoice = get().invoice;
			if (currentInvoice) {
				set({
					invoice: {
						...currentInvoice,
						// Keep only an explicit cart override locally. With no override,
						// the next preview re-resolves the backend default hierarchy.
						selling_price_list: selectedPriceList,
					},
				});
			}
			if (!get().invoice?.items.length) return null;
			return get().validateCart(api);
		},

		refreshPriceListPricing: async (priceList, api) => {
			invalidateCheckoutPreview();
			const refreshRevision = ++pricingRefreshRevision;
			const previousPriceList = get().selectedPriceList;
			set({ selectedPriceList: priceList });
			const requestedCustomer = getActiveCustomer(get())?.customer;
			let pricedItems: ItemDTO[];
			try {
				pricedItems = await runMutation(() => searchItems(api.searchItems, {
					pos_profile: get().posProfile,
					customer: requestedCustomer,
					price_list: priceList,
					limit: 500,
				}));
			} catch (error) {
				if (get().selectedPriceList === priceList) set({ selectedPriceList: previousPriceList });
				throw error;
			}
			// Ignore a slower response from an earlier selection.
			if (refreshRevision !== pricingRefreshRevision || get().selectedPriceList !== priceList) {
				return get().invoice;
			}
			await itemRepository.replaceAll(pricedItems);
			useRuntimeCacheStore.getState().touch();
			// Clear a previously selected list when returning to the customer's/profile
			// default. Otherwise a subsequent optimistic add can still inherit the old
			// list from the invoice even though the selector shows the default.
			const currentInvoice = get().invoice;
			if (currentInvoice) {
				set({
					invoice: {
						...currentInvoice,
						selling_price_list: priceList || undefined,
					},
				});
			}
			if (!get().invoice?.items.length) return null;
			return get().validateCart(api);
		},

		prepareGatewayPayment: (api, orderType) => prepareGatewayPayment(api, orderType),

		submitCart: async (
			payments,
			_printFormat,
			idempotencyKey,
			api,
			isOnline = false,
			isCreditSale = false,
			dueDate,
			loyaltyPoints,
			taxId,
			shippingAddressName,
			checkoutFields,
			orderType = "Sales Invoice",
			salesperson,
			salespersonToken,
		) => {
			if (!isOnline) {
				throw new Error("VunaPOS is online-only. Reconnect before completing this sale.");
			}
			invalidateCheckoutPreview();
			let invoice = get().invoice;
			if (!invoice) {
				return null;
			}
			// An edited draft keeps its original document type in the local-cart
			// source metadata. Preserve that type even when the workspace selector
			// is still set to its normal default (Sales Invoice).
			const effectiveOrderType =
				invoice.source_invoice_doctype === "Sales Order" ? "Sales Order" : orderType;

			const selectedCustomer = getActiveCustomer(get());
			const activePriceList = get().selectedPriceList;
			if (isOnline && isUnsyncedLocalCart(invoice) && effectiveOrderType !== "Sales Order") {
				const original = invoice;
				const profile = get().posProfile;
				invoice = await runMutation(() =>
					refreshAndValidateStock(
						original,
						profile,
						selectedCustomer?.customer,
						activePriceList,
						api,
					),
				);
				if (get().invoice !== original || get().posProfile !== profile ||
					get().selectedPriceList !== activePriceList || getActiveCustomer(get())?.customer !== selectedCustomer?.customer) {
					throw new Error("The cart changed during the stock check. Review it and retry.");
				}
				set({ invoice });
			}

			if (effectiveOrderType !== "Sales Order") {
				for (const item of invoice.items) {
					validateAvailableQty(item, item.qty);
				}
				validateManualBatchAllocations(invoice.items);
			}

			if (effectiveOrderType === "Sales Order") {
				const finishOrder = (submitted: InvoiceDTO): SubmitCartResult => {
					set({ invoice: null, selectedPriceList: undefined });
					// POSHomePage restores any non-default pricing context and dispatches the receipt.
					return { invoice: submitted, printPayload: null, renderBrowserReceipt: submitted.docstatus === 1 };
				};
				if (invoice.source_invoice_doctype === "Sales Order" && invoice.source_invoice_name) {
					const updated = await runMutation(() => syncLocalCartToSource(invoice, api));
					if (updated) {
						const submitted = await runMutation(() =>
							checkoutInvoice(api.checkoutInvoice, {
								invoice_doctype: "Sales Order",
								invoice_name: updated.name || invoice.source_invoice_name || "",
								payments,
								idempotency_key: idempotencyKey,
								is_credit_sale: isCreditSale,
								due_date: dueDate,
								loyalty_points: loyaltyPoints,
								tax_id: taxId,
								shipping_address_name: shippingAddressName,
								checkout_fields: checkoutFields,
								salesperson,
								salesperson_token: salespersonToken,
							}),
						);
						return finishOrder(submitted);
					}
				}
				if (!isUnsyncedLocalCart(invoice)) {
					throw new Error("Restore this held invoice as a Sales Invoice, or clear the cart and create a new Sales Order.");
				}
				const salesOrder = await runMutation(() =>
					createAndSubmitSalesOrder(api.createAndSubmitSalesOrder, {
						pos_profile: get().posProfile,
						customer: selectedCustomer?.customer,
						price_list: get().selectedPriceList,
						items: cartItemsPayload(invoice.items),
						payments,
						idempotency_key: idempotencyKey,
						delivery_date: dueDate,
						tax_id: taxId,
						shipping_address_name: shippingAddressName,
						checkout_fields: checkoutFields,
						salesperson,
						salesperson_token: salespersonToken,
					}),
				);
				return finishOrder(salesOrder);
			}

			const soldItems = invoice.items;
			const stockProfile = get().posProfile;
			const finishRetailInvoice = (submitted: InvoiceDTO): SubmitCartResult => {
				const queued = submitted.queue_status === "Queued" || submitted.queue_status === "Processing";
				const sourceName=invoice.source_invoice_name || invoice.name;
				const sourceType=invoice.source_invoice_doctype || invoice.doctype;
				set(state=>({ invoice: null, selectedPriceList: undefined,
					heldInvoices: state.heldInvoices.filter(row=>!(row.name===sourceName && row.doctype===sourceType)),
				}));
				refreshSoldItemStock(soldItems.map(item => item.item_code), stockProfile, api);
				return { invoice: submitted, printPayload: null, renderBrowserReceipt: !queued };
			};

			if (isUnsyncedLocalCart(invoice)) {
				const submittedInvoice = await runMutation(() =>
					createAndSubmitInvoice(api.createAndSubmitInvoice, {
						pos_profile: get().posProfile,
						customer: selectedCustomer?.customer,
						price_list: get().selectedPriceList,
						items: cartItemsPayload(invoice.items),
						payments,
						idempotency_key: idempotencyKey,
						is_credit_sale: isCreditSale,
						due_date: dueDate,
						loyalty_points: loyaltyPoints,
						tax_id: taxId,
						shipping_address_name: shippingAddressName,
						checkout_fields: checkoutFields,
						salesperson,
						salesperson_token: salespersonToken,
					}),
				);
				return finishRetailInvoice(submittedInvoice);
			}

			// Holds stay online-only for now - cutting them over to local-only is an explicit
			// feature change that needs client sign-off, not something to do silently here.
			const submittedInvoice = await runMutation(() => {
				if (isLocalCart(invoice)) {
					return syncLocalCartToSource(invoice, api).then((updatedInvoice) =>
						checkoutInvoice(api.checkoutInvoice, {
							invoice_doctype: updatedInvoice?.doctype || invoice.source_invoice_doctype || "",
							invoice_name: updatedInvoice?.name || invoice.source_invoice_name || "",
							payments,
							idempotency_key: idempotencyKey,
							is_credit_sale: isCreditSale,
							due_date: dueDate,
							loyalty_points: loyaltyPoints,
							tax_id: taxId,
							checkout_fields: checkoutFields,
							 salesperson,
							salesperson_token: salespersonToken,
						}),
					);
				}

				return checkoutInvoice(api.checkoutInvoice, {
					invoice_doctype: invoice.doctype,
					invoice_name: invoice.name,
					payments,
					idempotency_key: idempotencyKey,
					is_credit_sale: isCreditSale,
					due_date: dueDate,
					loyalty_points: loyaltyPoints,
					tax_id: taxId,
					checkout_fields: checkoutFields,
						salesperson,
						salesperson_token: salespersonToken,
				});
			});
			return finishRetailInvoice(submittedInvoice);
		},

		holdCart: async (api, orderType = "Sales Invoice", taxId) => {
			invalidateCheckoutPreview();
			const invoice = get().invoice;
			if (!invoice?.items?.length) {
				return null;
			}

			if (get().transactionOrderType !== "Sales Order" && invoice.source_invoice_doctype !== "Sales Order") {
				for (const item of invoice.items) {
					validateAvailableQty(item, item.qty);
				}
				validateManualBatchAllocations(invoice.items);
			}

			const selectedCustomer = getActiveCustomer(get());
			const posProfile = get().posProfile;

			const heldInvoice = await runMutation(() => {
				if (isLocalCart(invoice)) {
					if (invoice.source_invoice_doctype && invoice.source_invoice_name) {
						return syncLocalCartToSource(invoice, api).then((updatedInvoice) =>
							holdInvoice(api.holdInvoice, {
								tax_id: taxId,
								invoice_doctype: updatedInvoice?.doctype || invoice.source_invoice_doctype || "",
								invoice_name: updatedInvoice?.name || invoice.source_invoice_name || "",
							}),
						);
					}

					return createInvoiceFromCart(api.createInvoiceFromCart, {
						pos_profile: posProfile,
						customer: selectedCustomer?.customer,
						price_list: get().selectedPriceList,
						items: cartItemsPayload(invoice.items),
						loyalty_points: invoice.loyalty_points || undefined,
						invoice_doctype: orderType === "Sales Order" ? "Sales Order" : invoice.source_invoice_doctype || invoice.doctype,
					}).then((draftInvoice) =>
						holdInvoice(api.holdInvoice, {
							tax_id: taxId,
							invoice_doctype: draftInvoice.doctype,
							invoice_name: draftInvoice.name,
						}),
					);
				}

				return holdInvoice(api.holdInvoice, {
					tax_id: taxId,
					invoice_doctype: invoice.doctype,
					invoice_name: invoice.name,
				});
			});

			set({ invoice: null, selectedPriceList: undefined });
			await restoreDefaultCataloguePricing(api);
			await get().listHeld(api);
			return heldInvoice;
		},

		restoreHeldInvoice: async (heldInvoice, api) => {
			invalidateCheckoutPreview();
			const restoredInvoice = await runMutation(() =>
				restoreInvoice(api.restoreInvoice, {
					invoice_doctype: heldInvoice.doctype,
					invoice_name: heldInvoice.name,
				}),
			);
			set({
				invoice: invoiceToLocalCart(restoredInvoice),
				selectedPriceList: restoredInvoice.selling_price_list,
			});
			if (restoredInvoice.selling_price_list) {
				await get().refreshPriceListPricing(restoredInvoice.selling_price_list, api);
			}
			await get().listHeld(api);
			return restoredInvoice;
		},
		editDraftInvoice: async (invoiceDoctype, invoiceName, api) => {
			invalidateCheckoutPreview();
			if (!api.getInvoice) throw new Error("Draft editing is unavailable.");
			const draft = await runMutation(() => getInvoice(api.getInvoice!, {
				invoice_doctype: invoiceDoctype,
				invoice_name: invoiceName,
			}));
			if (draft.docstatus !== 0) throw new Error("Only draft transactions can be edited.");
			const local = invoiceToLocalCart(draft);
			set({ invoice: local, selectedPriceList: draft.selling_price_list, error: null });
			return local;
		},
	};
});
