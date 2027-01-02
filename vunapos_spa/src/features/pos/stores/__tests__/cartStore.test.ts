import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { db } from "../../../../lib/db";
import { META_KEYS } from "../../../../lib/repositories/metaRepository";
import type { CustomerDTO, HeldInvoiceDTO, InvoiceDTO, ItemDTO } from "../../types";
import { getActiveCustomer, useCartStore, type CartApi } from "../cartStore";

const previewCart = vi.fn().mockImplementation(async (params: { customer?: string; items: string }) => {
	const items = JSON.parse(params.items) as Array<{
		item_code: string;
		qty: number;
		uom?: string;
		conversion_factor?: number;
		batch_allocations?: Array<{ batch_no: string; qty: number }>;
		serial_allocations?: Array<{ serial_no: string; batch_no?: string | null }>;
		item_note?: string | null;
	}>;
	const rows = items.map((item, index) => ({
		row_name: `server-row-${index}`,
		item_code: item.item_code,
		item_name: item.item_code === "ITEM-1" ? "Widget" : item.item_code,
		qty: item.qty,
		uom: item.uom,
		conversion_factor: item.conversion_factor,
		rate: 100,
		price_list_rate: 100,
		amount: item.qty * 100,
		batch_allocations: item.batch_allocations,
		serial_allocations: item.serial_allocations,
		item_note: item.item_note,
	}));
	const total = rows.reduce((sum, item) => sum + item.amount, 0);
	return {
		doctype: "Sales Invoice",
		name: "Not invoiced yet",
		docstatus: 0,
		customer: params.customer,
		items: rows,
		taxes: [],
		totals: { net_total: total, total_taxes_and_charges: 0, grand_total: total, rounded_total: total },
	};
});

function makeApi(overrides: Partial<CartApi> = {}): CartApi {
	const reject = vi.fn().mockRejectedValue(new Error("unexpected API call in this test"));
	return {
		addItem: reject,
		getItemDetails: reject,
		getCheckoutItems: reject,
		getStockBalances: vi.fn().mockResolvedValue({}),
		searchItems: reject,
		resolveBarcode: reject,
		getItemBatches: reject,
		updateItem: reject,
		removeItem: reject,
		clearInvoice: reject,
		createInvoiceFromCart: reject,
		previewInvoice: previewCart,
		createAndSubmitInvoice: reject,
		createAndSubmitSalesOrder: reject,
		checkoutInvoice: reject,
		holdInvoice: reject,
		listHeldInvoices: reject,
		restoreInvoice: reject,
		updateInvoiceFromCart: reject,
		renderInvoice: reject,
		...overrides,
	};
}

function makeItem(overrides: Partial<ItemDTO> = {}): ItemDTO {
	return {
		item_code: "ITEM-1",
		item_name: "Widget",
		rate: 100,
		is_stock_item: 0,
		...overrides,
	} as ItemDTO;
}

const CUSTOMER: CustomerDTO = { customer: "CUST-1", customer_name: "Test Customer" };

beforeEach(async () => {
	useCartStore.getState().setCheckoutPreviewContext(undefined);
	previewCart.mockClear();
	await Promise.all([
		db.items.clear(),
		db.taxTemplates.clear(),
		db.itemTaxTemplates.clear(),
		db.profile.clear(),
		db.meta.clear(),
	]);
	await db.profile.put({ name: "Profile-1" });
	await db.meta.put({
		key: META_KEYS.posSession,
		value: {
			has_opening_entry: true,
			opening_entry: "OPEN-1",
			cashier: "cashier@example.com",
			pos_profile: "Profile-1",
			ready: true,
			status: "OPEN",
			opened_at: new Date(Date.now() - 60 * 60 * 1000).toISOString(),
			verified_at: new Date().toISOString(),
		},
	});
	useCartStore.setState({
		invoice: null,
		heldInvoices: [],
		isMutating: false,
		isHeldLoading: false,
		error: null,
		posProfile: "Profile-1",
		defaultCustomer: null,
		selectedCustomerOverride: undefined,
		selectedPriceList: undefined,
		newItemPosition: "Bottom",
		transactionOrderType: "Sales Invoice",
	});
});

afterEach(() => {
	vi.restoreAllMocks();
});

describe("getActiveCustomer (tri-state)", () => {
	it("uses defaultCustomer when override is undefined (unset)", () => {
		expect(getActiveCustomer({ selectedCustomerOverride: undefined, defaultCustomer: CUSTOMER })).toEqual(CUSTOMER);
	});

	it("returns null when explicitly cleared, even with a default present", () => {
		expect(getActiveCustomer({ selectedCustomerOverride: null, defaultCustomer: CUSTOMER })).toBeNull();
	});

	it("returns the chosen customer over the default", () => {
		const chosen: CustomerDTO = { customer: "CUST-2", customer_name: "Someone Else" };
		expect(getActiveCustomer({ selectedCustomerOverride: chosen, defaultCustomer: CUSTOMER })).toEqual(chosen);
	});
});

describe("addCartItem", () => {
	it("builds a new local cart from a cached item", async () => {
		await useCartStore.getState().addCartItem(makeItem(), makeApi());

		const invoice = useCartStore.getState().invoice;
		expect(invoice?.is_local).toBe(true);
		expect(invoice?.items).toHaveLength(1);
		expect(invoice?.items[0].item_code).toBe("ITEM-1");
		expect(invoice?.items[0].qty).toBe(1);
	});

	it("increments qty instead of duplicating a row when the same item is added again", async () => {
		await useCartStore.getState().addCartItem(makeItem(), makeApi());
		await useCartStore.getState().addCartItem(makeItem(), makeApi());

		const invoice = useCartStore.getState().invoice;
		expect(invoice?.items).toHaveLength(1);
		expect(invoice?.items[0].qty).toBe(2);
	});

	it.each([undefined, "Top", "Bottom"] as const)("respects new item position %s, defaulting to Top", async (position) => {
		useCartStore.getState().setNewItemPosition(position);
		await useCartStore.getState().addCartItem(makeItem(), makeApi());
		await useCartStore.getState().addCartItem(makeItem({ item_code: "ITEM-2" }), makeApi());

		expect(useCartStore.getState().invoice?.items.map((item) => item.item_code)).toEqual(
			position === "Bottom" ? ["ITEM-1", "ITEM-2"] : ["ITEM-2", "ITEM-1"],
		);
	});

	it("rejects when requested qty exceeds available stock for a stock-controlled item", async () => {
		const scarce = makeItem({ is_stock_item: 1, actual_qty: 0, allow_negative_stock: 0 });

		await expect(useCartStore.getState().addCartItem(scarce, makeApi())).rejects.toThrow(/Insufficient stock/);

		expect(useCartStore.getState().invoice).toBeNull();
	});

	it("allows an out-of-stock Sales Order item and preserves its sales UOM", async () => {
		useCartStore.setState({ transactionOrderType: "Sales Order" });
		const item = makeItem({
			item_code: "F61",
			item_name: "Dairy Joy",
			is_stock_item: 1,
			actual_qty: 2,
			allow_negative_stock: 0,
			stock_uom: "Nos",
			sales_uom: "Carton",
			uom: "Carton",
			conversion_factor: 24,
		});

		await useCartStore.getState().addCartItem(item, makeApi());

		expect(useCartStore.getState().invoice?.items[0]).toMatchObject({
			item_code: "F61",
			qty: 1,
			uom: "Carton",
			conversion_factor: 24,
		});
	});

	it("materializes a draft before a gateway payment so it has a document reference", async () => {
		await useCartStore.getState().addCartItem(makeItem(), makeApi());
		const createInvoiceFromCart = vi.fn().mockResolvedValue({
			doctype: "Sales Order",
			name: "SAL-ORD-GATEWAY-1",
			docstatus: 0,
			items: [{ item_code: "ITEM-1", qty: 1, rate: 100, amount: 100 }],
			totals: { grand_total: 100, rounded_total: 100 },
		});

		const prepared = await useCartStore.getState().prepareGatewayPayment(
			makeApi({ createInvoiceFromCart }),
			"Sales Order",
		);

		expect(createInvoiceFromCart).toHaveBeenCalledWith(expect.objectContaining({
			invoice_doctype: "Sales Order",
			items: expect.any(String),
		}));
		expect(prepared).toMatchObject({
			source_invoice_doctype: "Sales Order",
			source_invoice_name: "SAL-ORD-GATEWAY-1",
		});
	});
});

describe("scanBarcode", () => {
	it("adds the resolved item and increments it on repeated scans", async () => {
		const resolveBarcode = vi.fn().mockResolvedValue({
			ok: true,
			data: makeItem({ barcode: "0123456789" }),
		});
		const api = makeApi({ resolveBarcode });

		await useCartStore.getState().scanBarcode("0123456789", api);
		await useCartStore.getState().scanBarcode("0123456789", api);

		expect(resolveBarcode).toHaveBeenCalledTimes(2);
		expect(useCartStore.getState().invoice?.items).toHaveLength(1);
		expect(useCartStore.getState().invoice?.items[0].qty).toBe(2);
	});

	it("rejects an unknown barcode without creating a cart row", async () => {
		const api = makeApi({
			resolveBarcode: vi.fn().mockResolvedValue({
				ok: false,
				data: null,
				errors: [{ code: "BARCODE_NOT_FOUND", message: "No sellable item was found for barcode missing." }],
			}),
		});

		await expect(useCartStore.getState().scanBarcode("missing", api)).rejects.toThrow(/No .*item was found/);
		expect(useCartStore.getState().invoice).toBeNull();
	});

	it("keeps scanned serial and batch allocations attached to the cart row", async () => {
		const resolveBarcode = vi.fn()
			.mockResolvedValueOnce({
				ok: true,
				data: makeItem({
					item_code: "SERIAL-ITEM",
					has_serial_no: 1,
					scan_tracking: { type: "serial", serial_no: "SN-001" },
				}),
			})
			.mockResolvedValueOnce({
				ok: true,
				data: makeItem({
					item_code: "BATCH-ITEM",
					has_batch_no: 1,
					scan_tracking: { type: "batch", batch_no: "BATCH-001", available_qty: 5 },
				}),
			});
		const api = makeApi({ resolveBarcode });

		await useCartStore.getState().scanBarcode("SN-001", api);
		await useCartStore.getState().scanBarcode("BATCH-001", api);

		const rows = useCartStore.getState().invoice?.items || [];
		expect(rows[0].serial_allocations).toEqual([{ serial_no: "SN-001", batch_no: null }]);
		expect(rows[1].batch_allocations?.[0].batch_no).toBe("BATCH-001");
	});

	it("preserves the barcode UOM and keeps different UOMs on separate rows", async () => {
		const resolveBarcode = vi.fn()
			.mockResolvedValueOnce({
				ok: true,
				data: makeItem({ item_code: "UOM-ITEM", uom: "Box", stock_uom: "Nos", conversion_factor: 12, rate: 1200, barcode: "BOX-001" }),
			})
			.mockResolvedValueOnce({
				ok: true,
				data: makeItem({ item_code: "UOM-ITEM", uom: "Nos", stock_uom: "Nos", conversion_factor: 1, rate: 100, barcode: "NOS-001" }),
			});

		await useCartStore.getState().scanBarcode("BOX-001", makeApi({ resolveBarcode }));
		await useCartStore.getState().scanBarcode("NOS-001", makeApi({ resolveBarcode }));

		const rows = useCartStore.getState().invoice?.items || [];
		expect(rows).toHaveLength(2);
		expect(rows[0]).toMatchObject({ uom: "Box", conversion_factor: 12, qty: 1 });
		expect(rows[1]).toMatchObject({ uom: "Nos", conversion_factor: 1, qty: 1 });
	});
});

describe("updateCartItemQty", () => {
	it("updates only the selected UOM row when an item is present in multiple UOMs", async () => {
		const item = makeItem({
			item_code: "UOM-ITEM",
			item_name: "Dairy Joy",
			is_stock_item: 1,
			actual_qty: 48000,
			stock_uom: "Pcs",
			uoms: [
				{ uom: "Pcs", conversion_factor: 1, rate: 20 },
				{ uom: "Carton", conversion_factor: 24, rate: 480 },
			],
			uom: "Carton",
			conversion_factor: 24,
			rate: 480,
		});
		await useCartStore.getState().addCartItem(item, makeApi());
		await useCartStore.getState().addCartItem({ ...item, uom: "Pcs", conversion_factor: 1, rate: 20 }, makeApi());

		const rows = useCartStore.getState().invoice!.items;
		const cartonRow = rows.find((row) => row.uom === "Carton")!;
		const pcsRow = rows.find((row) => row.uom === "Pcs")!;

		await useCartStore.getState().updateCartItemQty(pcsRow.row_name, 20000, makeApi());

		const updatedRows = useCartStore.getState().invoice!.items;
		expect(updatedRows.find((row) => row.row_name === cartonRow.row_name)?.qty).toBe(1);
		expect(updatedRows.find((row) => row.row_name === pcsRow.row_name)?.qty).toBe(20000);
	});

	it("preserves separate UOM identities after delayed server pricing", async () => {
		useCartStore.setState({ defaultCustomer: CUSTOMER });
		const previewInvoice = vi.fn().mockImplementation(async (params: { items: string }) => {
			const items = JSON.parse(params.items) as Array<{ item_code: string; qty: number; uom?: string; conversion_factor?: number }>;
			return {
				ok: true,
				data: {
					doctype: "Sales Invoice",
					name: null,
					docstatus: 0,
					items: items.map((item) => ({
						row_name: item.item_code,
						item_code: item.item_code,
						item_name: item.item_code,
						qty: item.qty,
						uom: item.uom,
						conversion_factor: item.conversion_factor,
						rate: 100,
						price_list_rate: 100,
						amount: item.qty * 100,
					})),
					taxes: [],
					totals: { grand_total: 100, rounded_total: 100 },
				},
			};
		});
		const item = makeItem({
			item_code: "UOM-ITEM",
			stock_uom: "Pcs",
			uom: "Carton",
			conversion_factor: 24,
			uoms: [
				{ uom: "Pcs", conversion_factor: 1, rate: 20 },
				{ uom: "Carton", conversion_factor: 24, rate: 480 },
			],
		});
		const api = makeApi({ previewInvoice });

		await useCartStore.getState().addCartItem(item, api);
		await useCartStore.getState().addCartItem({ ...item, uom: "Pcs", conversion_factor: 1, rate: 20 }, api);
		await new Promise((resolve) => setTimeout(resolve, 180));

		const rows = useCartStore.getState().invoice!.items;
		expect(new Set(rows.map((row) => row.row_name)).size).toBe(2);
		const pcsRow = rows.find((row) => row.uom === "Pcs")!;
		await useCartStore.getState().updateCartItemQty(pcsRow.row_name, 20000, makeApi());
		expect(useCartStore.getState().invoice!.items.find((row) => row.uom === "Carton")?.qty).toBe(1);
	});

	it("targets the immutable cart line when ERPNext row names collide", async () => {
		const item = makeItem({
			item_code: "UOM-ITEM",
			item_name: "Dairy Joy",
			is_stock_item: 1,
			actual_qty: 48000,
			stock_uom: "Pcs",
			uom: "Carton",
			conversion_factor: 24,
			uoms: [
				{ uom: "Pcs", conversion_factor: 1, rate: 20 },
				{ uom: "Carton", conversion_factor: 24, rate: 480 },
			],
		});
		await useCartStore.getState().addCartItem(item, makeApi());
		await useCartStore.getState().addCartItem({ ...item, uom: "Pcs", conversion_factor: 1, rate: 20 }, makeApi());

		const invoice = useCartStore.getState().invoice!;
		useCartStore.setState({
			invoice: {
				...invoice,
				items: invoice.items.map((row) => ({ ...row, row_name: row.item_code })),
			},
		});
		const rows = useCartStore.getState().invoice!.items;
		const pcsRow = rows.find((row) => row.uom === "Pcs")!;
		expect(new Set(rows.map((row) => row.row_name)).size).toBe(1);
		expect(new Set(rows.map((row) => row.cart_line_id)).size).toBe(2);

		await useCartStore.getState().updateCartItemQty(pcsRow.cart_line_id!, 20000, makeApi());

		const updatedRows = useCartStore.getState().invoice!.items;
		expect(updatedRows.find((row) => row.uom === "Carton")?.qty).toBe(1);
		expect(updatedRows.find((row) => row.uom === "Pcs")?.qty).toBe(20000);
	});

	it("enforces stock across all UOM rows as soon as quantity changes", async () => {
		const item = makeItem({
			item_code: "F61",
			item_name: "Dairy Joy 200ml",
			is_stock_item: 1,
			actual_qty: 47583,
			stock_uom: "Pcs",
			uom: "Carton",
			conversion_factor: 24,
			uoms: [
				{ uom: "Pcs", conversion_factor: 1, rate: 20 },
				{ uom: "Carton", conversion_factor: 24, rate: 480 },
			],
		});
		await useCartStore.getState().addCartItem(item, makeApi());
		await useCartStore.getState().addCartItem({ ...item, uom: "Pcs", conversion_factor: 1, rate: 20 }, makeApi());

		let rows = useCartStore.getState().invoice!.items;
		await useCartStore.getState().updateCartItemQty(rows.find((row) => row.uom === "Carton")!.cart_line_id!, 1000, makeApi());
		rows = useCartStore.getState().invoice!.items;
		const pcsLineId = rows.find((row) => row.uom === "Pcs")!.cart_line_id!;
		await useCartStore.getState().updateCartItemQty(pcsLineId, 23583, makeApi());

		await expect(
			useCartStore.getState().updateCartItemQty(pcsLineId, 23584, makeApi()),
		).rejects.toThrow("You can enter up to 23,583 Pcs on this row");
		rows = useCartStore.getState().invoice!.items;
		expect(rows.find((row) => row.uom === "Carton")?.qty).toBe(1000);
		expect(rows.find((row) => row.uom === "Pcs")?.qty).toBe(23583);
	});

	it("reports the maximum allowed quantity in the row's selling UOM", async () => {
		const item = makeItem({
			item_code: "F61",
			item_name: "Dairy Joy 200ml",
			is_stock_item: 1,
			actual_qty: 47583,
			stock_uom: "Pcs",
			uom: "Carton",
			conversion_factor: 24,
		});
		await useCartStore.getState().addCartItem(item, makeApi());
		const row = useCartStore.getState().invoice!.items[0];

		await expect(
			useCartStore.getState().updateCartItemQty(row.cart_line_id!, 1983, makeApi()),
		).rejects.toThrow("Only 1,982.625 Carton is available for Dairy Joy 200ml");
		expect(useCartStore.getState().invoice!.items[0].qty).toBe(1);
	});

	it("removes the row when qty is set to zero", async () => {
		await useCartStore.getState().addCartItem(makeItem(), makeApi());
		await useCartStore.getState().addCartItem(makeItem({ item_code: "ITEM-2" }), makeApi());
		const rowName = useCartStore.getState().invoice!.items[0].row_name;

		await useCartStore.getState().updateCartItemQty(rowName, 0, makeApi());

		expect(useCartStore.getState().invoice?.items).toHaveLength(1);
	});

	it("nulls the invoice when the last row is removed", async () => {
		await useCartStore.getState().addCartItem(makeItem(), makeApi());
		const rowName = useCartStore.getState().invoice!.items[0].row_name;

		await useCartStore.getState().updateCartItemQty(rowName, 0, makeApi());

		expect(useCartStore.getState().invoice).toBeNull();
	});

	it("clears stale serial and batch allocations when quantity changes", async () => {
		await useCartStore.getState().addCartItem(
			makeItem({ has_batch_no: 1, has_serial_no: 1, actual_qty: 5 }),
			makeApi(),
		);
		const invoice = useCartStore.getState().invoice!;
		useCartStore.setState({
			invoice: {
				...invoice,
				items: [{
					...invoice.items[0],
					serial_and_batch_bundle: "SABB-OLD",
					batch_allocations: [{ batch_no: "BATCH-1", qty: 1 }],
					serial_allocations: [{ serial_no: "SERIAL-1", batch_no: "BATCH-1" }],
				}],
			},
		});

		await useCartStore.getState().updateCartItemQty(invoice.items[0].row_name, 2, makeApi());

		expect(useCartStore.getState().invoice?.items[0]).toMatchObject({
			qty: 2,
			serial_and_batch_bundle: null,
			batch_allocations: [],
			serial_allocations: [],
		});
	});

	// Bug report: an item-level tax vanished after a qty change. Root cause:
	// assembledToInvoiceDTO's item mapping didn't copy item_tax_template onto its
	// output, so the next previewLocalCart pass found none and zeroed the tax.
	it("keeps taxing an item-level-taxed item correctly after a qty change (not just on the initial add)", async () => {
		await db.items.put({
			item_code: "ITEM-TAXED",
			item_name: "Taxed Widget",
			rate: 1200,
			item_tax_template: "Kenya Tax - TC",
			modified: "2026-07-10",
		});
		await db.itemTaxTemplates.put({
			name: "Kenya Tax - TC",
			modified: "2026-07-10",
			taxes: [{ account_head: "VAT - TC", rate: 16 }],
		});
		await db.meta.put({
			key: META_KEYS.taxSettings,
			value: { add_taxes_from_item_tax_template: true, add_taxes_from_taxes_and_charges_template: false },
		});
		const taxedItem = makeItem({
			item_code: "ITEM-TAXED",
			item_name: "Taxed Widget",
			rate: 1200,
			item_tax_template: "Kenya Tax - TC",
		} as Partial<ItemDTO>);

		await useCartStore.getState().addCartItem(taxedItem, makeApi());
		// Sanity check: the initial add computes tax correctly (192 = 16% of 1200) -
		// the bug only manifests on the *next* preview round-trip.
		expect(useCartStore.getState().invoice?.totals.total_taxes_and_charges).toBeCloseTo(192, 2);

		const rowName = useCartStore.getState().invoice!.items[0].row_name;
		await useCartStore.getState().updateCartItemQty(rowName, 3, makeApi());

		const invoice = useCartStore.getState().invoice;
		expect(invoice?.totals.net_total).toBeCloseTo(3600, 2);
		expect(invoice?.totals.total_taxes_and_charges).toBeCloseTo(576, 2);
		expect(invoice?.totals.grand_total).toBeCloseTo(4176, 2);
		expect(invoice?.taxes?.[0]?.account_head).toBe("VAT - TC");
	});
});

describe("duplicateCartItem", () => {
	it("keeps duplicate identities through live previews and changes only one line on catalogue add", async () => {
		useCartStore.getState().setDefaultCustomer(CUSTOMER);
		const product = makeItem({ uom: "Nos", stock_uom: "Nos" });
		await useCartStore.getState().addCartItem(product, makeApi());
		const source = useCartStore.getState().invoice!.items[0];
		await useCartStore.getState().duplicateCartItem(source.cart_line_id!, makeApi());
		const copy = useCartStore.getState().invoice!.items[1];
		await useCartStore.getState().updateCartItemQty(copy.cart_line_id!, 3, makeApi());
		expect(useCartStore.getState().invoice!.items.map(row => row.cart_line_id)).toEqual([source.cart_line_id, copy.cart_line_id]);
		await useCartStore.getState().addCartItem(product, makeApi());
		expect(useCartStore.getState().invoice!.items.map(row => row.qty)).toEqual([2, 3]);
	});

	it("validates combined stock before creating a copy", async () => {
		await useCartStore.getState().addCartItem(makeItem({ is_stock_item: 1, actual_qty: 1 }), makeApi());
		const source = useCartStore.getState().invoice!.items[0];
		await expect(useCartStore.getState().duplicateCartItem(source.cart_line_id!, makeApi())).rejects.toThrow();
		expect(useCartStore.getState().invoice!.items).toHaveLength(1);
	});

	it("duplicates a clean independent row and changes only its selected unit", async () => {
		const item = makeItem({
			item_code: "F61",
			item_name: "Dairy Joy 200ml",
			is_stock_item: 1,
			actual_qty: 47583,
			stock_uom: "Pcs",
			uom: "Carton",
			conversion_factor: 24,
			rate: 480,
			price_list_rate: 480,
			uoms: [
				{ uom: "Pcs", conversion_factor: 1, rate: 20 },
				{ uom: "Carton", conversion_factor: 24, rate: 480 },
			],
		});
		await useCartStore.getState().addCartItem(item, makeApi());
		const carton = useCartStore.getState().invoice!.items[0];

		await useCartStore.getState().duplicateCartItem(carton.cart_line_id!, makeApi());
		const copy = useCartStore.getState().invoice!.items[1];
		expect(copy.uom).toBe("Carton");
		await useCartStore.getState().updateCartItemUom(copy.cart_line_id!, "Pcs", 1, makeApi());

		const rows = useCartStore.getState().invoice!.items;
		expect(rows).toHaveLength(2);
		expect(rows[0]).toMatchObject({ uom: "Carton", qty: 1, rate: 480 });
		expect(rows[1]).toMatchObject({
			uom: "Pcs",
			qty: 1,
			rate: 20,
			item_note: null,
			batch_allocations: [],
			serial_allocations: [],
		});
		expect(rows[0].cart_line_id).not.toBe(rows[1].cart_line_id);
	});

	it("keeps same-unit duplicates separate through quantity changes and removal", async () => {
		await useCartStore.getState().addCartItem(makeItem({ uom: "Nos", stock_uom: "Nos" }), makeApi());
		const row = useCartStore.getState().invoice!.items[0];

		await useCartStore.getState().duplicateCartItem(row.cart_line_id!, makeApi());
        const copy = useCartStore.getState().invoice!.items[1];
        expect(copy.cart_line_id).not.toBe(row.cart_line_id);
        await useCartStore.getState().updateCartItemQty(copy.cart_line_id!, 3, makeApi());
        expect(useCartStore.getState().invoice!.items.map(item => item.qty)).toEqual([1, 3]);
        await useCartStore.getState().updateCartItemQty(copy.cart_line_id!, 0, makeApi());
        expect(useCartStore.getState().invoice!.items).toHaveLength(1);
	});

	it("places the duplicate at the top when configured by the POS Profile", async () => {
		useCartStore.getState().setNewItemPosition("Top");
		const item = makeItem({
			item_code: "F61",
			stock_uom: "Pcs",
			uom: "Carton",
			conversion_factor: 24,
			uoms: [
				{ uom: "Pcs", conversion_factor: 1, rate: 20 },
				{ uom: "Carton", conversion_factor: 24, rate: 480 },
			],
		});
		await useCartStore.getState().addCartItem(item, makeApi());
		const source = useCartStore.getState().invoice!.items[0];

		await useCartStore.getState().duplicateCartItem(source.cart_line_id!, makeApi());

		expect(useCartStore.getState().invoice!.items.map((row) => row.uom)).toEqual(["Carton", "Carton"]);
        expect(useCartStore.getState().invoice!.items[1].cart_line_id).toBe(source.cart_line_id);
	});
});

describe("catalogue pricing rule preview", () => {
	it("uses the quantity-one promotional rate without creating a manual override", async () => {
		await useCartStore.getState().addCartItem(makeItem({
			rate: 90,
			price_list_rate: 100,
			pricing_rule: {
				rate: 90,
				discount_percentage: 10,
				pricing_rules: ["RULE-10"],
				preview_qty: 1,
			},
		}), makeApi());

		expect(useCartStore.getState().invoice?.items[0]).toMatchObject({
			rate: 90,
			price_list_rate: 100,
			pricing_override: undefined,
		});
	});

	it("stops assuming a quantity-one rule after quantity changes", async () => {
		await useCartStore.getState().addCartItem(makeItem({
			rate: 90,
			price_list_rate: 100,
			pricing_rule: {
				rate: 90,
				discount_percentage: 10,
				pricing_rules: ["RULE-10"],
				preview_qty: 1,
			},
		}), makeApi());
		const rowName = useCartStore.getState().invoice!.items[0].row_name;

		await useCartStore.getState().updateCartItemQty(rowName, 2, makeApi());

		expect(useCartStore.getState().invoice?.items[0]).toMatchObject({ rate: 100, amount: 200 });
	});
});

describe("live cart pricing rules", () => {
	it("reprices the complete cart on the server when quantity crosses a rule threshold", async () => {
		useCartStore.setState({ defaultCustomer: CUSTOMER });
		const previewInvoice = vi.fn().mockImplementation(async (params: { items: string }) => {
			const [item] = JSON.parse(params.items) as Array<{ item_code: string; qty: number }>;
			const rate = item.qty >= 5 ? 80 : 100;
			return {
				doctype: "Sales Invoice",
				name: "Not invoiced yet",
				docstatus: 0,
				customer: "CUST-1",
				items: [{
					row_name: "server-row",
					item_code: item.item_code,
					item_name: "Widget",
					qty: item.qty,
					rate,
					price_list_rate: 100,
					discount_percentage: item.qty >= 5 ? 20 : 0,
					pricing_rules: item.qty >= 5 ? '["BULK-20"]' : null,
					amount: item.qty * rate,
				}],
				taxes: [],
				totals: {
					net_total: item.qty * rate,
					total_taxes_and_charges: 0,
					grand_total: item.qty * rate,
					rounded_total: item.qty * rate,
				},
			};
		});
		const api = makeApi({ previewInvoice });

		await useCartStore.getState().addCartItem(makeItem(), api);
		await vi.waitFor(() => expect(previewInvoice).toHaveBeenCalledTimes(1));
		const rowName = useCartStore.getState().invoice!.items[0].row_name;
		await useCartStore.getState().updateCartItemQty(rowName, 5, api);
		await vi.waitFor(() => expect(previewInvoice).toHaveBeenCalledTimes(2));

		expect(previewInvoice).toHaveBeenCalledTimes(2);
		expect(useCartStore.getState().invoice?.items[0]).toMatchObject({
			qty: 5,
			rate: 80,
			discount_percentage: 20,
			pricing_rules: '["BULK-20"]',
		});
		expect(useCartStore.getState().invoice?.totals.grand_total).toBe(400);
	});

	it("does not send server-generated free rows back as cashier cart items", async () => {
		useCartStore.setState({ defaultCustomer: CUSTOMER });
		const previewInvoice = vi.fn().mockImplementation(async (params: { items: string }) => {
			const paidItems = JSON.parse(params.items) as Array<{ item_code: string; qty: number }>;
			return {
				doctype: "Sales Invoice",
				name: "Not invoiced yet",
				docstatus: 0,
				customer: "CUST-1",
				items: [
					{ row_name: "paid", item_code: paidItems[0].item_code, item_name: "Widget", qty: paidItems[0].qty, rate: 100, amount: 100 },
					{ row_name: "free", item_code: "FREE-1", item_name: "Gift", qty: 1, rate: 0, amount: 0, is_free_item: true, pricing_rules: '["BUY-GET"]' },
				],
				taxes: [],
				totals: { net_total: 100, total_taxes_and_charges: 0, grand_total: 100, rounded_total: 100 },
			};
		});
		const api = makeApi({ previewInvoice });

		await useCartStore.getState().addCartItem(makeItem(), api);
		await vi.waitFor(() => expect(previewInvoice).toHaveBeenCalledTimes(1));
		await useCartStore.getState().updateCartItemNote("paid", "Packed", api);
		await vi.waitFor(() => expect(previewInvoice).toHaveBeenCalledTimes(2));

		const secondPayload = JSON.parse(previewInvoice.mock.calls[1][0].items) as Array<{ item_code: string }>;
		expect(secondPayload).toEqual([expect.objectContaining({ item_code: "ITEM-1" })]);
		expect(useCartStore.getState().invoice?.items).toHaveLength(2);
		expect(useCartStore.getState().invoice?.items[1]).toMatchObject({ item_code: "FREE-1", is_free_item: true });
	});
});

describe("updateCartItemPricing", () => {
	it("replaces the previous discount using the original price-list rate", async () => {
		await db.profile.put({
			name: "Profile-1",
			allow_discount_change: true,
			allow_rate_change: true,
		});
		await db.items.put({
			item_code: "ITEM-1",
			item_name: "Widget",
			rate: 100,
			price_list_rate: 100,
			modified: "2026-07-10",
		});
		await useCartStore.getState().addCartItem(makeItem({ rate: 100, price_list_rate: 100 }), makeApi());
		const rowName = useCartStore.getState().invoice!.items[0].row_name;

		await useCartStore.getState().updateCartItemPricing(
			rowName,
			{ type: "discount_percentage", value: 20 },
			makeApi(),
		);
		expect(useCartStore.getState().invoice?.items[0].rate).toBe(80);

		await useCartStore.getState().updateCartItemPricing(
			rowName,
			{ type: "discount_amount", value: 8 },
			makeApi(),
		);
		expect(useCartStore.getState().invoice?.items[0].rate).toBe(92);

		await useCartStore.getState().updateCartItemPricing(
			rowName,
			{ type: "discount_percentage", value: 10 },
			makeApi(),
		);
		expect(useCartStore.getState().invoice?.items[0]).toMatchObject({
			price_list_rate: 100,
			rate: 90,
			discount_percentage: 10,
			discount_amount: 10,
		});
	});
});

describe("refreshCartConfiguration", () => {
	it("recalculates an active cart and replaces stale catalogue metadata", async () => {
		useCartStore.setState({ defaultCustomer: CUSTOMER });
		await useCartStore.getState().addCartItem(makeItem({ rate: 100 }), makeApi());
		await db.items.put({
			item_code: "ITEM-1",
			item_name: "Widget",
			rate: 116,
			actual_qty: 12,
			item_tax_template: "VAT 16%",
			item_tax: {
				template: "VAT 16%",
				tax_rate: 16,
				inclusive_tax_rate: 16,
				exclusive_tax_rate: 0,
				inclusive: true,
				net_rate: 100,
				tax_amount: 16,
				gross_rate: 116,
				accounts: [{ account_head: "VAT - TC", rate: 16, included_in_print_rate: true }],
			},
			modified: "2026-07-29",
		});
		const previewInvoice = vi.fn().mockResolvedValue({
			doctype: "Sales Invoice",
			name: "Not invoiced yet",
			docstatus: 0,
			items: [{
				row_name: "server-row",
				item_code: "ITEM-1",
				item_name: "Widget",
				qty: 1,
				rate: 116,
				amount: 116,
			}],
			taxes: [{ account_head: "VAT - TC", rate: 16, tax_amount: 16 }],
			totals: { net_total: 100, total_taxes_and_charges: 16, grand_total: 116, rounded_total: 116 },
		});

		const refreshed = await useCartStore.getState().refreshCartConfiguration(
			makeApi({ previewInvoice }),
		);

		expect(previewInvoice).toHaveBeenCalledOnce();
		expect(refreshed?.totals.grand_total).toBe(116);
		expect(refreshed?.items[0]).toMatchObject({
			rate: 116,
			actual_qty: 12,
			item_tax_template: "VAT 16%",
			item_tax: { inclusive: true, tax_rate: 16 },
		});
		expect(useCartStore.getState().invoice).toEqual(refreshed);
	});

	it("refreshes a customerless cart locally without checkout-grade validation", async () => {
		await useCartStore.getState().addCartItem(makeItem({ rate: 100 }), makeApi());
		await db.items.put({
			item_code: "ITEM-1",
			item_name: "Widget",
			rate: 125,
			price_list_rate: 125,
			actual_qty: 8,
			modified: "2026-07-29",
		});
		const previewInvoice = vi.fn();

		const refreshed = await useCartStore.getState().refreshCartConfiguration(
			makeApi({ previewInvoice }),
		);

		expect(previewInvoice).not.toHaveBeenCalled();
		expect(refreshed?.items[0]).toMatchObject({ rate: 125, price_list_rate: 125, actual_qty: 8 });
		expect(refreshed?.totals.grand_total).toBe(125);
		expect(useCartStore.getState().error).toBeNull();
	});
});

describe("refreshCustomerPricing", () => {
	it("refreshes the catalogue and active cart for the selected customer's price list", async () => {
		await useCartStore.getState().addCartItem(makeItem({ rate: 100 }), makeApi());
		const selected = { customer: "MWENDWA", customer_name: "Mwendwa" };
		useCartStore.getState().setSelectedCustomer(selected);
		const searchItems = vi.fn().mockResolvedValue([makeItem({ rate: 75, price_list_rate: 75 })]);
		const previewInvoice = vi.fn().mockResolvedValue({
			doctype: "Sales Invoice",
			name: "Not invoiced yet",
			docstatus: 0,
			customer: selected.customer,
			customer_name: selected.customer_name,
			items: [{
				...useCartStore.getState().invoice!.items[0],
				rate: 75,
				price_list_rate: 75,
				amount: 75,
			}],
			totals: { net_total: 75, grand_total: 75, rounded_total: 75 },
		});

		await useCartStore.getState().refreshCustomerPricing(selected, makeApi({ searchItems, previewInvoice }));

		expect(searchItems).toHaveBeenCalledWith({
			pos_profile: "Profile-1",
			customer: "MWENDWA",
			limit: 500,
		});
		expect((await db.items.get("ITEM-1"))?.rate).toBe(75);
		expect(useCartStore.getState().invoice?.items[0].rate).toBe(75);
		expect(useCartStore.getState().invoice?.customer).toBe("MWENDWA");
	});
});

describe("refreshPriceListPricing", () => {
	it("joins an identical live cart preview, but revalidates after it settles", async () => {
		vi.useFakeTimers();
		try {
			useCartStore.setState({ defaultCustomer: CUSTOMER });
			let finish!: (value: unknown) => void;
			const previewInvoice = vi.fn().mockImplementationOnce(() => new Promise(resolve => { finish = resolve; }));
			const api = makeApi({ previewInvoice });
			await useCartStore.getState().addCartItem(makeItem(), api);
			const invoice = useCartStore.getState().invoice;
			await vi.advanceTimersByTimeAsync(120);
			expect(previewInvoice).toHaveBeenCalledTimes(1);
			const validation = useCartStore.getState().validateCart(api, "Sales Invoice");
			expect(previewInvoice).toHaveBeenCalledTimes(1);
			finish(invoice);
			await validation;
			previewInvoice.mockResolvedValue(invoice);
			await useCartStore.getState().validateCart(api, "Sales Invoice");
			expect(previewInvoice).toHaveBeenCalledTimes(2);
		} finally {
			vi.useRealTimers();
		}
	});
	it("keeps the selected list on a subsequent optimistic cart addition", async () => {
		useCartStore.setState({ selectedPriceList: "Retail" });
		await useCartStore.getState().addCartItem(
			makeItem({ rate: 80, price_list_rate: 80 }),
			makeApi(),
		);

		expect(useCartStore.getState().invoice).toMatchObject({
			selling_price_list: "Retail",
			items: [{ rate: 80, price_list_rate: 80 }],
		});
	});

	it("does not apply a preview that returned after the cashier changed the price list", async () => {
		useCartStore.setState({ defaultCustomer: CUSTOMER });
		await useCartStore.getState().addCartItem(makeItem(), makeApi());
		const invoice = useCartStore.getState().invoice;
		let finish!: (invoice: unknown) => void;
		const previewInvoice = vi.fn(() => new Promise(resolve => { finish = resolve; }));
		const validation = useCartStore.getState().validateCart(makeApi({ previewInvoice }));
		useCartStore.setState({ selectedPriceList: "Retail" });
		finish(invoice);
		await expect(validation).rejects.toThrow("cart changed");
		expect(useCartStore.getState().invoice).toBe(invoice);
	});

	it("leaves the cart intact when the cashier goes back before totals arrive", async () => {
		await useCartStore.getState().addCartItem(makeItem(), makeApi());
		const original = useCartStore.getState().invoice;
		const request = new AbortController();
		let finish!: (invoice: unknown) => void;
		const previewInvoice = vi.fn(() => new Promise(resolve => { finish = resolve; }));
		const checking = useCartStore.getState().validateCart(makeApi({ previewInvoice }), "Sales Invoice", request.signal);
		request.abort();
		finish(original);
		await expect(checking).resolves.toBeNull();
		expect(useCartStore.getState().invoice).toBe(original);
	});

	it("delegates customer-default resolution to ERPNext when no manual override is active", async () => {
		useCartStore.setState({
			defaultCustomer: { ...CUSTOMER, default_price_list: "Retail" },
			selectedPriceList: undefined,
		});
		await useCartStore.getState().addCartItem(
			makeItem({ rate: 3000, price_list_rate: 3000 }),
			makeApi(),
		);

		const previewInvoice = vi.fn().mockResolvedValue(useCartStore.getState().invoice);
		await useCartStore.getState().validateCart(makeApi({ previewInvoice }));

		expect(previewInvoice).toHaveBeenCalledWith(expect.objectContaining({
			customer: "CUST-1",
			price_list: undefined,
		}));
		expect(useCartStore.getState().invoice?.items).toMatchObject([
			{ rate: 3000, price_list_rate: 3000 },
		]);
	});

	it("sends the cart override instead of a customer default", async () => {
		useCartStore.setState({
			defaultCustomer: { ...CUSTOMER, default_price_list: "Retail" },
			selectedPriceList: "Standard Selling",
		});
		await useCartStore.getState().addCartItem(
			makeItem({ rate: 5430, price_list_rate: 5430 }),
			makeApi(),
		);
		const previewInvoice = vi.fn().mockResolvedValue(useCartStore.getState().invoice);
		await useCartStore.getState().validateCart(makeApi({ previewInvoice }));

		expect(previewInvoice).toHaveBeenCalledWith(expect.objectContaining({
			customer: "CUST-1",
			price_list: "Standard Selling",
		}));
	});

	it("uses Sales Order for checkout validation when selected in the workspace", async () => {
		useCartStore.setState({ defaultCustomer: CUSTOMER });
		await useCartStore.getState().addCartItem(makeItem(), makeApi());
		const previewInvoice = vi.fn().mockResolvedValue(useCartStore.getState().invoice);

		await useCartStore.getState().validateCart(
			makeApi({ previewInvoice }),
			"Sales Order",
		);

		expect(previewInvoice).toHaveBeenCalledWith(expect.objectContaining({
			invoice_doctype: "Sales Order",
		}));
	});

	it("reprices the catalogue and current cart using the manually selected list", async () => {
		await useCartStore.getState().addCartItem(makeItem({ rate: 100 }), makeApi());
		const searchItems = vi.fn().mockResolvedValue([makeItem({ rate: 80, price_list_rate: 80 })]);
		const previewInvoice = vi.fn().mockResolvedValue({
			...useCartStore.getState().invoice!,
			selling_price_list: "Wholesale",
			items: [{ ...useCartStore.getState().invoice!.items[0], rate: 80, price_list_rate: 80, amount: 80 }],
			totals: { net_total: 80, grand_total: 80, rounded_total: 80 },
		});

		await useCartStore.getState().refreshPriceListPricing(
			"Wholesale",
			makeApi({ searchItems, previewInvoice }),
		);

		expect(searchItems).toHaveBeenCalledWith({
			pos_profile: "Profile-1",
			customer: undefined,
			price_list: "Wholesale",
			limit: 500,
		});
		expect(useCartStore.getState().selectedPriceList).toBe("Wholesale");
		expect(useCartStore.getState().invoice?.selling_price_list).toBe("Wholesale");
		expect((await db.items.get("ITEM-1"))?.rate).toBe(80);
	});

	it("customer repricing preserves a manual price-list selection", async () => {
		useCartStore.setState({ selectedPriceList: "Wholesale" });
		const searchItems = vi.fn().mockResolvedValue([]);

		await useCartStore.getState().refreshCustomerPricing(null, makeApi({ searchItems }));

		expect(searchItems).toHaveBeenCalledWith({
			pos_profile: "Profile-1",
			customer: undefined,
			price_list: "Wholesale",
			limit: 500,
		});
		expect(useCartStore.getState().selectedPriceList).toBe("Wholesale");
	});
});

describe("validateCart", () => {
	it("stores the exact loyalty credit returned by the server preview", async () => {
		useCartStore.setState({ defaultCustomer: CUSTOMER });
		await useCartStore.getState().addCartItem(makeItem(), makeApi());
		const previewInvoice = vi.fn().mockResolvedValue({
			doctype: "Sales Invoice",
			name: "Not invoiced yet",
			docstatus: 0,
			customer: "CUST-1",
			items: [{ row_name: "server-row", item_code: "ITEM-1", item_name: "Widget", qty: 1, rate: 100, amount: 100 }],
			taxes: [],
			loyalty_points: 20,
			loyalty_amount: 12.5,
			totals: { net_total: 100, total_taxes_and_charges: 0, grand_total: 100, rounded_total: 100 },
		});

		const preview = await useCartStore.getState().previewLoyaltyRedemption(20, makeApi({ previewInvoice }));

		expect(previewInvoice).toHaveBeenCalledWith(expect.objectContaining({ loyalty_points: 20 }));
		expect(preview).toMatchObject({ loyalty_points: 20, loyalty_amount: 12.5 });
		expect(useCartStore.getState().invoice).toMatchObject({ loyalty_points: 20, loyalty_amount: 12.5 });
	});

	it("repairs a stale partial serial selection before requesting automatic allocation", async () => {
		useCartStore.setState({
			defaultCustomer: CUSTOMER,
			invoice: {
				doctype: "VunaPOS Cart",
				name: "Not invoiced yet",
				docstatus: 0,
				is_local: true,
				items: [{
					row_name: "row-1",
					item_code: "SERIAL-BATCH-1",
					item_name: "Batched and Serialed 1",
					qty: 2,
					rate: 100,
					amount: 200,
					has_batch_no: 1,
					has_serial_no: 1,
					serial_allocations: [{ serial_no: "SERIAL-1", batch_no: "BATCH-1" }],
				}],
				totals: { grand_total: 200, rounded_total: 200 },
			},
		});
		const previewInvoice = vi.fn().mockImplementation(async (params: { items: string }) => {
			const submittedItems = JSON.parse(params.items);
			expect(submittedItems[0].serial_allocations).toEqual([]);
			return {
				doctype: "Sales Invoice",
				name: "Not invoiced yet",
				docstatus: 0,
				items: [{
					...useCartStore.getState().invoice!.items[0],
					serial_allocations: [
						{ serial_no: "SERIAL-1", batch_no: "BATCH-1" },
						{ serial_no: "SERIAL-2", batch_no: "BATCH-1" },
					],
				}],
				totals: { grand_total: 200, rounded_total: 200 },
			};
		});

		const validated = await useCartStore.getState().validateCart(makeApi({ previewInvoice }));

		expect(validated?.items[0].serial_allocations).toHaveLength(2);
	});
});

describe("clearCart", () => {
	it.each(["Sales Invoice", "POS Invoice", "Sales Order"] as const)("deletes an empty restored %s instead of skipping its source", async (doctype) => {
		useCartStore.setState({ invoice: {
			doctype: "Sales Invoice", name: "Not invoiced yet", docstatus: 0, is_local: true,
			source_invoice_doctype: doctype, source_invoice_name: "DRAFT-1",
			items: [], totals: { grand_total: 0 },
		} as InvoiceDTO });
		const clearInvoice = vi.fn().mockResolvedValue({ items: [], deleted: true });
		await useCartStore.getState().clearCart(makeApi({ clearInvoice, listHeldInvoices: vi.fn().mockResolvedValue([]) }));
		expect(clearInvoice).toHaveBeenCalledWith(expect.objectContaining({ invoice_doctype: doctype, invoice_name: "DRAFT-1" }));
		expect(useCartStore.getState().invoice).toBeNull();
	});

	it("keeps the cart when the server refuses draft deletion", async () => {
		await useCartStore.getState().addCartItem(makeItem(), makeApi());
		const invoice = { ...useCartStore.getState().invoice!, source_invoice_doctype: "Sales Invoice", source_invoice_name: "DRAFT-1" };
		useCartStore.setState({ invoice });
		const clearInvoice = vi.fn().mockRejectedValue(new Error("This draft has payment activity."));
		await expect(useCartStore.getState().clearCart(makeApi({ clearInvoice }))).rejects.toThrow("payment activity");
		expect(useCartStore.getState().invoice).toBe(invoice);
	});

	it("does not keep a deleted server draft when refreshing held invoices fails", async () => {
		useCartStore.setState({ invoice: {
			doctype: "Sales Invoice", name: "DRAFT-1", docstatus: 0, is_local: false,
			items: [], totals: { grand_total: 0 },
		} as InvoiceDTO });
		const clearInvoice = vi.fn().mockResolvedValue({ items: [], deleted: true });
		await expect(useCartStore.getState().clearCart(makeApi({ clearInvoice,
			listHeldInvoices: vi.fn().mockRejectedValue(new Error("Refresh failed")),
		}))).resolves.toBeUndefined();
		expect(clearInvoice).toHaveBeenCalledWith(expect.objectContaining({ invoice_name: "DRAFT-1" }));
		expect(useCartStore.getState().invoice).toBeNull();
	});
	it("empties a brand-new local cart directly, no API call needed", async () => {
		await useCartStore.getState().addCartItem(makeItem(), makeApi());

		await useCartStore.getState().clearCart(makeApi());

		expect(useCartStore.getState().invoice).toBeNull();
	});

	it("is a no-op-safe call when the cart is already empty", async () => {
		await expect(useCartStore.getState().clearCart(makeApi())).resolves.toBeUndefined();
		expect(useCartStore.getState().invoice).toBeNull();
	});

	it("clears the server-side draft and refreshes held invoices when backed by a source invoice", async () => {
		useCartStore.setState({
			invoice: {
				doctype: "Sales Invoice",
				name: "Not invoiced yet",
				docstatus: 0,
				is_local: true,
				source_invoice_doctype: "Sales Invoice",
				source_invoice_name: "SINV-0009",
				items: [{ row_name: "r1", item_code: "ITEM-1", item_name: "Widget", qty: 1, rate: 100, amount: 100 }],
				totals: { net_total: 100, total_taxes_and_charges: 0, grand_total: 100, rounded_total: 100 },
			},
		});
		const clearInvoice = vi.fn().mockResolvedValue({});
		const listHeldInvoices = vi.fn().mockResolvedValue([]);

		await useCartStore.getState().clearCart(makeApi({ clearInvoice, listHeldInvoices }));

		expect(clearInvoice).toHaveBeenCalledWith(
			expect.objectContaining({ invoice_doctype: "Sales Invoice", invoice_name: "SINV-0009" }),
		);
		expect(listHeldInvoices).toHaveBeenCalled();
		expect(useCartStore.getState().invoice).toBeNull();
	});
});

describe("submitCart", () => {
	beforeEach(async () => {
		await db.items.put({ item_code: "ITEM-1", item_name: "Widget", rate: 100, modified: "2026-07-10" });
		useCartStore.setState({ defaultCustomer: CUSTOMER });
		await useCartStore.getState().addCartItem(makeItem(), makeApi());
	});

	it("returns null when there is no active cart", async () => {
		useCartStore.setState({ invoice: null });

		const result = await useCartStore.getState().submitCart([], null, "idem-1", makeApi(), true);

		expect(result).toBeNull();
	});

	it("sends manual multi-batch allocations directly to the server", async () => {
		const row = useCartStore.getState().invoice?.items[0];
		expect(row).toBeDefined();
		await useCartStore.getState().updateCartItemBatchAllocations(
			row!.row_name,
			[
				{ batch_no: "BATCH-A", qty: 0.4 },
				{ batch_no: "BATCH-B", qty: 0.6 },
			],
			makeApi(),
		);

		const createAndSubmitInvoice = vi.fn().mockResolvedValue({
			doctype: "Sales Invoice", name: "SINV-1", docstatus: 1, items: [], totals: {},
		});
		await useCartStore.getState().submitCart(
			[{ mode_of_payment: "Cash", amount: 100 }], null, "idem-batches",
			makeApi({
				getCheckoutItems: vi.fn().mockResolvedValue([makeItem()]),
				createAndSubmitInvoice,
				renderInvoice: vi.fn().mockRejectedValue(new Error("no print")),
			}), true,
		);

		const submittedItems = JSON.parse(createAndSubmitInvoice.mock.calls[0][0].items);
		expect(submittedItems[0].batch_allocations).toEqual([
			{ batch_no: "BATCH-A", qty: 0.4 },
			{ batch_no: "BATCH-B", qty: 0.6 },
		]);
	});

	it("rejects an incomplete saved manual allocation", async () => {
		const row = useCartStore.getState().invoice?.items[0];
		await expect(
			useCartStore.getState().updateCartItemBatchAllocations(
				row!.row_name,
				[{ batch_no: "BATCH-A", qty: 0.5 }],
				makeApi(),
			),
		).rejects.toThrow(/must equal the quantity/);
	});

	it("allows incomplete manual batch allocations for Sales Orders", async () => {
		useCartStore.setState({ transactionOrderType: "Sales Order" });
		const row = useCartStore.getState().invoice?.items[0];
		expect(row).toBeDefined();

		await expect(
			useCartStore.getState().updateCartItemBatchAllocations(
				row!.row_name,
				[{ batch_no: "BATCH-A", qty: 0.5 }],
				makeApi(),
			),
		).resolves.toBeUndefined();
		expect(useCartStore.getState().invoice?.items[0].batch_allocations).toEqual([
			{ batch_no: "BATCH-A", qty: 0.5 },
		]);
	});

	it("submits directly with the checkout idempotency key and clears the cart", async () => {
		await db.items.put({ item_code: "ITEM-1", item_name: "Widget", rate: 100, actual_qty: 5, modified: "2026-07-10" });
		const createAndSubmitInvoice = vi.fn().mockResolvedValue({
			doctype: "Sales Invoice", name: "ACC-SINV-0001", docstatus: 1, items: [], totals: {},
		});
		const renderInvoice = vi.fn().mockResolvedValue({
			invoice_doctype: "Sales Invoice",
			invoice_name: "ACC-SINV-0001",
			print_format: null,
			html: "<html>receipt</html>",
		});

		let releaseStock!: (value: Record<string, number>) => void;
		const getStockBalances = vi.fn(() => new Promise<Record<string, number>>(resolve => { releaseStock = resolve; }));
		const result = await useCartStore
			.getState()
			.submitCart([{ mode_of_payment: "Cash", amount: 100 }], null, "idem-1", makeApi({
				getCheckoutItems: vi.fn().mockResolvedValue([makeItem({ actual_qty: 4 })]), getStockBalances, createAndSubmitInvoice, renderInvoice,
			}), true);

		expect(result?.invoice.name).toBe("ACC-SINV-0001");
		expect(result?.invoice.docstatus).toBe(1);
		expect(result?.renderBrowserReceipt).toBe(true);
		expect(renderInvoice).not.toHaveBeenCalled();
		expect(useCartStore.getState().invoice).toBeNull();
		await vi.waitFor(() => expect(getStockBalances).toHaveBeenCalledWith({ pos_profile: "Profile-1", item_codes: ["ITEM-1"] }));
		releaseStock({ "ITEM-1": 4 });
		await vi.waitFor(async () => expect((await db.items.get("ITEM-1"))?.actual_qty).toBe(4));
		expect(createAndSubmitInvoice).toHaveBeenCalledWith(expect.objectContaining({ idempotency_key: "idem-1" }));
	});

	it("clears a reserved queued sale without trying to print the draft", async () => {
		const renderInvoice = vi.fn();
		const result = await useCartStore.getState().submitCart(
			[{ mode_of_payment: "Cash", amount: 100 }],
			null,
			"idem-queued",
			makeApi({
				getCheckoutItems: vi.fn().mockResolvedValue([makeItem({ actual_qty: 4 })]),
				createAndSubmitInvoice: vi.fn().mockResolvedValue({
					doctype: "Sales Invoice",
					name: "ACC-SINV-QUEUED-1",
					docstatus: 0,
					queue_status: "Queued",
					items: [],
					totals: {},
				}),
				renderInvoice,
			}),
			true,
		);

		expect(result?.invoice.queue_status).toBe("Queued");
		expect(result?.printPayload).toBeNull();
		expect(renderInvoice).not.toHaveBeenCalled();
		expect(useCartStore.getState().invoice).toBeNull();
	});

	it("passes the selected credit-sale state to direct server checkout", async () => {
		const createAndSubmitInvoice = vi.fn().mockResolvedValue({
			doctype: "Sales Invoice", name: "ACC-SINV-CREDIT-1", docstatus: 1, items: [], totals: {},
		});

		await useCartStore.getState().submitCart(
			[], null, "idem-credit", makeApi({
				getCheckoutItems: vi.fn().mockResolvedValue([makeItem()]),
				createAndSubmitInvoice,
				renderInvoice: vi.fn().mockRejectedValue(new Error("no print")),
			}), true, true, "2026-08-28",
		);

		expect(createAndSubmitInvoice).toHaveBeenCalledWith(expect.objectContaining({
			idempotency_key: "idem-credit",
			is_credit_sale: true,
			due_date: "2026-08-28",
			payments: "[]",
		}));
	});

	it("creates a submitted Sales Order when the selected order type is Sales Order", async () => {
		const createAndSubmitSalesOrder = vi.fn().mockResolvedValue({
			doctype: "Sales Order", name: "SAL-ORD-1", docstatus: 1, items: [], totals: {},
		});
		const createAndSubmitInvoice = vi.fn();
		const renderInvoice = vi.fn().mockRejectedValue(new Error("no print"));

		const result = await useCartStore.getState().submitCart(
			[],
			null,
			"idem-order",
			makeApi({
				getCheckoutItems: vi.fn().mockResolvedValue([makeItem()]),
				createAndSubmitInvoice,
				createAndSubmitSalesOrder,
				renderInvoice,
			}),
			true,
			false,
			undefined,
			undefined,
			undefined,
			undefined,
			undefined,
			"Sales Order",
		);

		expect(result?.invoice.name).toBe("SAL-ORD-1");
		expect(createAndSubmitInvoice).not.toHaveBeenCalled();
		expect(createAndSubmitSalesOrder).toHaveBeenCalledWith(expect.objectContaining({
			idempotency_key: "idem-order",
			items: expect.any(String),
		}));
		expect(JSON.parse(createAndSubmitSalesOrder.mock.calls[0][0].items)).toEqual([
			expect.objectContaining({ item_code: "ITEM-1", qty: 1 }),
		]);
		expect(useCartStore.getState().invoice).toBeNull();
	});

	it("preserves the cart when direct server submission fails", async () => {
		await expect(
			useCartStore.getState().submitCart(
				[{ mode_of_payment: "Cash", amount: 100 }], null, "idem-1",
				makeApi({
					getCheckoutItems: vi.fn().mockResolvedValue([makeItem()]),
					createAndSubmitInvoice: vi.fn().mockRejectedValue(new Error("Totals do not match")),
				}), true,
			),
		).rejects.toThrow(/Totals do not match/);
		expect(useCartStore.getState().invoice).not.toBeNull();
		expect(useCartStore.getState().error).toMatch(/Totals do not match/);
	});

	it("rejects checkout while offline and preserves the cart", async () => {
		await expect(useCartStore.getState().submitCart(
			[{ mode_of_payment: "Cash", amount: 100 }], null, "idem-offline", makeApi(), false,
		)).rejects.toThrow(/online-only/);
		expect(useCartStore.getState().invoice).not.toBeNull();
	});

	it("checks multiple items in one batch and cannot submit a partially verified cart", async () => {
		await useCartStore.getState().addCartItem(makeItem({ item_code: "ITEM-2" }), makeApi());
		const getCheckoutItems = vi.fn().mockResolvedValue([makeItem()]);
		const createAndSubmitInvoice = vi.fn();
		await expect(useCartStore.getState().submitCart(
			[{ mode_of_payment: "Cash", amount: 200 }], null, "missing-item",
			makeApi({ getCheckoutItems, createAndSubmitInvoice }), true,
		)).rejects.toThrow("Could not verify stock for ITEM-2");
		expect(getCheckoutItems).toHaveBeenCalledTimes(1);
		expect(getCheckoutItems.mock.calls[0][0].item_codes.sort()).toEqual(["ITEM-1", "ITEM-2"]);
		expect(createAndSubmitInvoice).not.toHaveBeenCalled();
	});

	it("refreshes stock before online checkout and preserves a rejected sale", async () => {
		const getCheckoutItems = vi.fn().mockResolvedValue(
			[makeItem({ is_stock_item: 1, actual_qty: 0, allow_negative_stock: 0 })],
		);
		useCartStore.setState({ defaultCustomer: CUSTOMER });
		await useCartStore.getState().addCartItem(
			makeItem({ is_stock_item: 1, actual_qty: 5, allow_negative_stock: 0 }),
			makeApi(),
		);

		await expect(
			useCartStore
				.getState()
				.submitCart(
					[{ mode_of_payment: "Cash", amount: 100 }],
					null,
					"idem-stock",
					makeApi({ getCheckoutItems }),
					true,
				),
		).rejects.toThrow(/Available quantity is 0/);

		expect(getCheckoutItems).toHaveBeenCalledWith({
			item_codes: ["ITEM-1"],
			pos_profile: "Profile-1",
			customer: "CUST-1",
		});
		expect(useCartStore.getState().invoice).not.toBeNull();
	});

	it("does not refresh or validate stock for an online Sales Order checkout", async () => {
		const getCheckoutItems = vi.fn().mockRejectedValue(new Error("stock refresh should not run"));
		const createAndSubmitSalesOrder = vi.fn().mockResolvedValue({
			doctype: "Sales Order", name: "SAL-ORD-STOCK-1", docstatus: 1, items: [], totals: {},
		});
		useCartStore.setState({ transactionOrderType: "Sales Order" });
		await useCartStore.getState().addCartItem(
			makeItem({
				item_code: "SO-ITEM",
				is_stock_item: 1,
				actual_qty: 0,
				allow_negative_stock: 0,
				uom: "Carton",
				stock_uom: "Nos",
				conversion_factor: 24,
			}),
			makeApi(),
		);

		const result = await useCartStore.getState().submitCart(
			[{ mode_of_payment: "Cash", amount: 100 }],
			null,
			"idem-so-stock",
			makeApi({ getCheckoutItems, createAndSubmitSalesOrder }),
			true,
			false,
			undefined,
			undefined,
			undefined,
			undefined,
			undefined,
			"Sales Order",
		);

		expect(getCheckoutItems).not.toHaveBeenCalled();
		expect(createAndSubmitSalesOrder).toHaveBeenCalled();
		expect(result?.invoice.doctype).toBe("Sales Order");
		expect(result?.renderBrowserReceipt).toBe(true);
		expect(useCartStore.getState().invoice).toBeNull();
	});

	it("revalidates stock after switching a Sales Order cart to Invoice", async () => {
		useCartStore.setState({ transactionOrderType: "Sales Order" });
		await useCartStore.getState().addCartItem(
			makeItem({ is_stock_item: 1, actual_qty: 0, allow_negative_stock: 0 }),
			makeApi(),
		);
		useCartStore.setState({ transactionOrderType: "Sales Invoice" });
		const getCheckoutItems = vi.fn().mockResolvedValue(
			[makeItem({ is_stock_item: 1, actual_qty: 0, allow_negative_stock: 0 })],
		);

		await expect(useCartStore.getState().submitCart(
			[{ mode_of_payment: "Cash", amount: 100 }],
			null,
			"idem-switched-invoice",
			makeApi({ getCheckoutItems }),
			true,
		)).rejects.toThrow(/Available quantity is 0/);
		expect(getCheckoutItems).toHaveBeenCalledWith(expect.objectContaining({ item_codes: ["ITEM-1"] }));
	});

	it("checks out a held/source-tracked invoice through the server", async () => {
		useCartStore.setState({
			invoice: {
				doctype: "Sales Invoice",
				name: "SINV-0005",
				docstatus: 0,
				is_local: false,
				items: [{ row_name: "r1", item_code: "ITEM-1", item_name: "Widget", qty: 1, rate: 100, amount: 100 }],
				totals: { net_total: 100, total_taxes_and_charges: 0, grand_total: 100, rounded_total: 100 },
			},
		});
		const checkoutInvoice = vi.fn().mockResolvedValue({
			doctype: "Sales Invoice",
			name: "SINV-0005",
			docstatus: 1,
			items: [],
			totals: { net_total: 100, total_taxes_and_charges: 0, grand_total: 100, rounded_total: 100 },
		});
		const renderInvoice = vi.fn().mockRejectedValue(new Error("print server down"));
		useCartStore.setState({heldInvoices:[
			{doctype:"Sales Invoice",name:"SINV-0005"},
			{doctype:"Sales Invoice",name:"SINV-KEEP"},
		]});

		const result = await useCartStore
			.getState()
			.submitCart([{ mode_of_payment: "Cash", amount: 100 }], null, "idem-1", makeApi({ checkoutInvoice, renderInvoice }), true);

		// Render failure on this path is non-fatal - the sale already succeeded server-side.
		expect(useCartStore.getState().heldInvoices).toEqual([{doctype:"Sales Invoice",name:"SINV-KEEP"}]);
		expect(result?.invoice.docstatus).toBe(1);
		expect(result?.printPayload).toBeNull();
		expect(useCartStore.getState().invoice).toBeNull();
	});
});

describe("validateCart", () => {
	it("replaces local totals with the server preview before checkout", async () => {
		useCartStore.setState({ defaultCustomer: CUSTOMER });
		await useCartStore.getState().addCartItem(makeItem(), makeApi());
		const previewInvoice = vi.fn().mockResolvedValue({
			doctype: "Sales Invoice",
			name: "Not invoiced yet",
			docstatus: 0,
			customer: "CUST-1",
			items: [{ row_name: "server-row", item_code: "ITEM-1", item_name: "Widget", qty: 1, rate: 125, amount: 125 }],
			taxes: [],
			totals: { net_total: 125, total_taxes_and_charges: 0, grand_total: 125, rounded_total: 125 },
		});

		const validated = await useCartStore.getState().validateCart(makeApi({ previewInvoice }));

		expect(validated?.items[0].rate).toBe(125);
		expect(validated?.totals.grand_total).toBe(125);
		expect(useCartStore.getState().invoice?.totals.grand_total).toBe(125);
		expect(previewInvoice).toHaveBeenCalledWith(expect.objectContaining({
			pos_profile: "Profile-1",
			customer: "CUST-1",
		}));
	});

	it("validates a restored hold using its original server doctype", async () => {
		useCartStore.setState({
			invoice: {
				doctype: "VunaPOS Cart",
				name: "SINV-HELD-1",
				docstatus: 0,
				is_local: true,
				source_invoice_doctype: "Sales Invoice",
				source_invoice_name: "SINV-HELD-1",
				items: [{ row_name: "row-1", item_code: "ITEM-1", item_name: "Widget", qty: 1, rate: 100, amount: 100 }],
				totals: { net_total: 100, total_taxes_and_charges: 0, grand_total: 100, rounded_total: 100 },
			},
		});
		const previewInvoice = vi.fn().mockResolvedValue({
			doctype: "Sales Invoice",
			name: "Not invoiced yet",
			docstatus: 0,
			items: [{ row_name: "server-row", item_code: "ITEM-1", item_name: "Widget", qty: 1, rate: 100, amount: 100 }],
			taxes: [],
			totals: { net_total: 100, total_taxes_and_charges: 0, grand_total: 100, rounded_total: 100 },
		});

		await useCartStore.getState().validateCart(makeApi({ previewInvoice }));

		expect(previewInvoice).toHaveBeenCalledWith(expect.objectContaining({ invoice_doctype: "Sales Invoice" }));
		expect(useCartStore.getState().invoice).toMatchObject({
			doctype: "Sales Invoice",
			is_local: true,
			source_invoice_doctype: "Sales Invoice",
			source_invoice_name: "SINV-HELD-1",
		});
	});
});

describe("recent checkout preview reuse", () => {
	beforeEach(() => vi.useFakeTimers());
	afterEach(() => vi.useRealTimers());
	const openCheckout = (api: CartApi) => useCartStore.getState().validateCart(api, "Sales Invoice", new AbortController().signal);
	async function setup() {
		useCartStore.setState({ defaultCustomer: CUSTOMER });
		useCartStore.getState().setCheckoutPreviewContext({ opening: "OPEN-1", user: "Cashier" });
		const api = makeApi();
		await useCartStore.getState().addCartItem(makeItem(), api);
		return api;
	}

	it("opens checkout without another request after matching background pricing", async () => {
		const api = await setup();
		await vi.advanceTimersByTimeAsync(120);
		expect(previewCart).toHaveBeenCalledTimes(1);
		const result = await openCheckout(api);
		expect(result?.totals.grand_total).toBe(100);
		expect(previewCart).toHaveBeenCalledTimes(1);
	});

	it("reuses a settled checkout preview but never for an explicit refresh", async () => {
		const api = await setup();
		await openCheckout(api);
		await openCheckout(api);
		expect(previewCart).toHaveBeenCalledTimes(1);
		await useCartStore.getState().validateCart(api);
		expect(previewCart).toHaveBeenCalledTimes(2);
	});

	it.each([15_000, 300_000, 3_600_000])("reuses unchanged pricing after %s ms", async (elapsed) => {
		const api = await setup();
		await openCheckout(api);
		vi.setSystemTime(Date.now() + elapsed);
		await openCheckout(api);
		expect(previewCart).toHaveBeenCalledTimes(1);
	});

	it("revalidates after clock rollback", async () => {
		const api = await setup();
		await openCheckout(api);
		vi.setSystemTime(Date.now() - 1);
		await openCheckout(api);
		expect(previewCart).toHaveBeenCalledTimes(2);
	});

	it.each(["customer", "quantity", "price list", "session", "configuration", "draft", "profile"])("does not reuse after a %s change", async (change) => {
		const api = await setup();
		await openCheckout(api);
		const state = useCartStore.getState();
		if (change === "customer") state.setSelectedCustomer({ customer: "OTHER", customer_name: "Other" });
		if (change === "profile") state.setPosProfile("Profile-2");
		if (change === "price list") useCartStore.setState({ selectedPriceList: "Wholesale" });
		if (change === "session") state.setCheckoutPreviewContext({ opening: "OPEN-2", user: "Other" });
		if (change === "configuration") state.invalidateCheckoutPreview();
		if (change === "quantity") useCartStore.setState({ invoice: { ...state.invoice!, items: state.invoice!.items.map(item => ({ ...item, qty: 2 })) } });
		if (change === "draft") useCartStore.setState({ invoice: { ...state.invoice!, source_invoice_name: "DRAFT-1", source_invoice_doctype: "Sales Invoice" } });
		await openCheckout(api);
		expect(previewCart).toHaveBeenCalledTimes(2);
	});

	it("invalidates on disconnect and reconnect even with the same context", async () => {
		const api = await setup();
		await openCheckout(api);
		useCartStore.getState().setCheckoutPreviewContext(undefined);
		useCartStore.getState().setCheckoutPreviewContext({ opening: "OPEN-1", user: "Cashier" });
		await openCheckout(api);
		expect(previewCart).toHaveBeenCalledTimes(2);
	});

	it("does not apply an in-flight response after context invalidation", async () => {
		await setup();
		let finish!: (value: InvoiceDTO) => void;
		const api = makeApi({ previewInvoice: vi.fn(() => new Promise(resolve => { finish = resolve; })) });
		const original = useCartStore.getState().invoice!;
		const request = openCheckout(api);
		useCartStore.getState().invalidateCheckoutPreview();
		finish(original);
		await expect(request).rejects.toThrow("cart changed");
		expect(useCartStore.getState().invoice).toBe(original);
	});

	it("clears the reusable preview when a newer request fails", async () => {
		const api = await setup();
		await openCheckout(api);
		previewCart.mockRejectedValueOnce(new Error("network unavailable"));
		await expect(useCartStore.getState().validateCart(api)).rejects.toThrow("network unavailable");
		useCartStore.setState({ error: null });
		await openCheckout(api);
		expect(previewCart).toHaveBeenCalledTimes(3);
	});

	it("does not reuse an opening snapshot after a payment pricing refresh fails", async () => {
		const api = await setup();
		await openCheckout(api);
		previewCart.mockRejectedValueOnce(new Error("network unavailable"));
		await expect(useCartStore.getState().previewLoyaltyRedemption(0, api)).rejects.toThrow("network unavailable");
		useCartStore.setState({ error: null });
		await openCheckout(api);
		expect(previewCart).toHaveBeenCalledTimes(3);
	});
});

describe("holdCart", () => {
	it("returns null for an empty cart", async () => {
		useCartStore.setState({ invoice: null });

		const result = await useCartStore.getState().holdCart(makeApi());

		expect(result).toBeNull();
	});

	describe("brand-new local cart", () => {
		beforeEach(async () => {
			await db.items.put({ item_code: "ITEM-1", item_name: "Widget", rate: 100, modified: "2026-07-10" });
			useCartStore.setState({ defaultCustomer: CUSTOMER });
			await useCartStore.getState().addCartItem(makeItem(), makeApi());
		});

		it("creates and holds a server draft directly", async () => {
			const draft = { doctype: "Sales Invoice", name: "ACC-SINV-DRAFT-1", docstatus: 0, items: [], totals: {} };
			const held = { ...draft, name: "ACC-SINV-HELD-1" };
			const createInvoiceFromCart = vi.fn().mockResolvedValue(draft);
			const holdInvoice = vi.fn().mockResolvedValue(held);
			const listHeldInvoices = vi.fn().mockResolvedValue([]);
			const result = await useCartStore.getState().holdCart(makeApi({ createInvoiceFromCart, holdInvoice, listHeldInvoices }));
			expect(result?.name).toBe("ACC-SINV-HELD-1");
			expect(result?.docstatus).toBe(0);
			expect(useCartStore.getState().invoice).toBeNull();
			expect(createInvoiceFromCart).toHaveBeenCalledOnce();
			expect(holdInvoice).toHaveBeenCalledOnce();
		});

		it("persists an applied loyalty redemption on the held draft", async () => {
			const invoice = useCartStore.getState().invoice!;
			useCartStore.setState({ invoice: { ...invoice, loyalty_points: 15, loyalty_amount: 10 } });
			const draft = { doctype: "Sales Invoice", name: "ACC-SINV-DRAFT-LOYALTY", docstatus: 0, items: [], totals: {} };
			const createInvoiceFromCart = vi.fn().mockResolvedValue(draft);
			const holdInvoice = vi.fn().mockResolvedValue({ ...draft, is_held: true });

			await useCartStore.getState().holdCart(makeApi({
				createInvoiceFromCart,
				holdInvoice,
				listHeldInvoices: vi.fn().mockResolvedValue([]),
			}));

			expect(createInvoiceFromCart).toHaveBeenCalledWith(expect.objectContaining({ loyalty_points: 15 }));
		});

		it("preserves the cart when server draft creation fails", async () => {
			await expect(useCartStore.getState().holdCart(makeApi({
				createInvoiceFromCart: vi.fn().mockRejectedValue(new Error("Server unavailable")),
			}))).rejects.toThrow(/Server unavailable/);
			expect(useCartStore.getState().invoice).not.toBeNull();
		});

		it("holds a combined batch-and-serial item immediately after serial selection", async () => {
			const invoice = useCartStore.getState().invoice!;
			const serialItem = {
				...invoice.items[0],
				item_code: "SERIAL-BATCH-1",
				item_name: "Batched and Serialed 1",
				has_batch_no: 1,
				has_serial_no: 1,
				actual_qty: 1,
			};
			useCartStore.setState({ invoice: { ...invoice, items: [serialItem] } });
			const serial = { serial_no: "SERIAL-0001", batch_no: "BATCH-0001" };

			const saving = useCartStore.getState().updateCartItemSerialAllocations(
				serialItem.row_name,
				[serial],
				makeApi(),
			);
			const draft = { doctype: "Sales Invoice", name: "ACC-SINV-DRAFT-1", docstatus: 0, items: [], totals: {} };
			const held = { ...draft, name: "ACC-SINV-HELD-1", is_held: true };
			const createInvoiceFromCart = vi.fn().mockResolvedValue(draft);
			const holdInvoice = vi.fn().mockResolvedValue(held);
			const listHeldInvoices = vi.fn().mockResolvedValue([]);

			const result = await useCartStore.getState().holdCart(makeApi({
				createInvoiceFromCart,
				holdInvoice,
				listHeldInvoices,
			}));
			await saving;

			const payload = createInvoiceFromCart.mock.calls[0][0] as { items: string };
			expect(JSON.parse(payload.items)[0].serial_allocations).toEqual([serial]);
			expect(result?.name).toBe("ACC-SINV-HELD-1");
			expect(useCartStore.getState().invoice).toBeNull();
		});
	});

	it("holds an already server-tracked invoice via the server directly (unchanged, online-only)", async () => {
		useCartStore.setState({
			invoice: {
				doctype: "Sales Invoice",
				name: "SINV-0005",
				docstatus: 0,
				is_local: false,
				items: [{ row_name: "r1", item_code: "ITEM-1", item_name: "Widget", qty: 1, rate: 100, amount: 100 }],
				totals: { net_total: 100, total_taxes_and_charges: 0, grand_total: 100, rounded_total: 100 },
			},
		});
		const held: HeldInvoiceDTO = { doctype: "Sales Invoice", name: "SINV-0005" };
		const holdInvoice = vi.fn().mockResolvedValue(held);
		const listHeldInvoices = vi.fn().mockResolvedValue([held]);

		const result = await useCartStore.getState().holdCart(makeApi({ holdInvoice, listHeldInvoices }));

		expect(holdInvoice).toHaveBeenCalledWith(
			expect.objectContaining({ invoice_doctype: "Sales Invoice", invoice_name: "SINV-0005" }),
		);
		expect(result?.name).toBe("SINV-0005");
		expect(useCartStore.getState().invoice).toBeNull();
		expect(useCartStore.getState().heldInvoices).toEqual([held]);
	});
});

describe("restoreHeldInvoice", () => {
	it("restores a held invoice into a local, editable cart and refreshes the held list", async () => {
		const held: HeldInvoiceDTO = {
			doctype: "Sales Invoice",
			name: "SINV-0007",
			customer: "CUST-1",
			grand_total: 100,
		};
		const restored: InvoiceDTO = {
			doctype: held.doctype,
			name: held.name,
			docstatus: 0,
			customer: held.customer,
			items: [{ row_name: "r1", item_code: "ITEM-1", item_name: "Widget", qty: 1, rate: 100, amount: 100 }],
			totals: { net_total: 100, total_taxes_and_charges: 0, grand_total: 100, rounded_total: 100 },
		};
		const restoreInvoice = vi.fn().mockResolvedValue(restored);
		const listHeldInvoices = vi.fn().mockResolvedValue([]);

		const result = await useCartStore.getState().restoreHeldInvoice(held, makeApi({ restoreInvoice, listHeldInvoices }));

		expect(result.name).toBe("SINV-0007");
		expect(useCartStore.getState().invoice?.is_local).toBe(true);
		expect(useCartStore.getState().invoice?.source_invoice_name).toBe("SINV-0007");
		expect(listHeldInvoices).toHaveBeenCalled();
	});

	// Bug report: restoring a held taxed cart lost its tax, so the pre-filled payment
	// no longer matched the server total and checkout failed. Root cause:
	// invoiceToLocalCart rebuilt totals via buildLocalCart, which hardcoded
	// total_taxes_and_charges to 0 instead of preserving the server-computed totals.
	it("preserves the real (taxed) totals from the server when restoring a held invoice, not a recomputed zero-tax total", async () => {
		const held: HeldInvoiceDTO = {
			doctype: "Sales Invoice",
			name: "SINV-0008",
			customer: "CUST-1",
			grand_total: 1392,
		};
		const restored: InvoiceDTO = {
			doctype: held.doctype,
			name: held.name,
			docstatus: 0,
			customer: held.customer,
			items: [
				{ row_name: "r1", item_code: "ITEM-TAXED", item_name: "Taxed Widget", qty: 1, rate: 1200, amount: 1200 },
			],
			taxes: [
				{ account_head: "VAT - TC", rate: 16, tax_amount: 192, total: 1392, included_in_print_rate: false },
			],
			totals: { net_total: 1200, total_taxes_and_charges: 192, grand_total: 1392, rounded_total: 1392 },
		};
		const restoreInvoice = vi.fn().mockResolvedValue(restored);
		const listHeldInvoices = vi.fn().mockResolvedValue([]);

		await useCartStore.getState().restoreHeldInvoice(held, makeApi({ restoreInvoice, listHeldInvoices }));

		const invoice = useCartStore.getState().invoice;
		expect(invoice?.totals.total_taxes_and_charges).toBeCloseTo(192, 2);
		expect(invoice?.totals.grand_total).toBeCloseTo(1392, 2);
		expect(invoice?.taxes?.[0]?.account_head).toBe("VAT - TC");
	});
});
