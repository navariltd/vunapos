import { db } from "../db";
import { searchCatalogue } from "../catalogueSearch";
import type { CachedItem } from "../types";

function isUnavailable(item: CachedItem): boolean {
	return Boolean(item.is_stock_item ?? true)
		&& !item.allow_negative_stock
		&& item.actual_qty !== undefined
		&& item.actual_qty !== null
		&& Number(item.actual_qty || 0) <= 0;
}

export const itemRepository = {
	async replaceAll(items: Array<Omit<CachedItem, "modified"> & { modified?: string }>): Promise<void> {
		await db.items.clear();
		await db.items.bulkPut(items.map((item) => ({ ...item, modified: item.modified || "" })));
	},

	async getAll(): Promise<CachedItem[]> {
		return db.items.toArray();
	},

	async getByCode(itemCode: string): Promise<CachedItem | undefined> {
		return db.items.get(itemCode);
	},

	async updateActualQty(itemCode: string, actualQty: number | null | undefined): Promise<void> {
		const item = await db.items.get(itemCode);
		if (!item) return;
		await db.items.put({ ...item, actual_qty: actualQty });
	},

	async search(query: string, limit = 50, options?: { hideUnavailable?: boolean; watchUnavailable?: boolean }): Promise<CachedItem[]> {
		const all = await db.items.toArray();
		if (options?.hideUnavailable && options.watchUnavailable) {
			const matches = searchCatalogue(all, query);
			// Preserve a full page of sellable matches and watch nearby hidden rows for receipts.
			return [...matches.filter(i => !isUnavailable(i)).slice(0, limit), ...matches.filter(isUnavailable).slice(0, limit)];
		}
		return searchCatalogue(all.filter(item => !options?.hideUnavailable || !isUnavailable(item)), query).slice(0, limit);
	},

	async getByBarcode(barcode: string): Promise<CachedItem | undefined> {
		return (await db.items.toArray()).find((item) => item.barcode === barcode);
	},

	async count(): Promise<number> {
		return db.items.count();
	},
};
