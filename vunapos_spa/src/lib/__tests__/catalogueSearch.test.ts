import { describe, expect, it } from "vitest";
import { barcodeMatch, requiresManualSelection, searchCatalogue } from "../catalogueSearch";

describe("typed catalogue search", () => {
	const pack = { item_code: "MILK", item_name: "Milk", barcode: "UNIT", barcodes: ["UNIT", "00987600"] };
	const unit = { item_code: "TEA", item_name: "Tea", barcode: "9876" };
	const named = { item_code: "9876-C", item_name: "Coffee" };

	it("ranks an exact barcode before a carton fragment and an item-code match", () => {
		expect(searchCatalogue([named, pack, unit], " 9876 ")).toEqual([unit, pack, named]);
		expect(barcodeMatch(pack, "9876")).toBe("partial");
		expect(barcodeMatch(pack, "00987600")).toBe("exact");
	});

	it("does not treat short digits or partial letters as barcode matches", () => {
		expect(searchCatalogue([pack], "987")).toEqual([]);
		expect(searchCatalogue([pack], "uni")).toEqual([]);
		expect(searchCatalogue([pack], "unit")).toEqual([pack]);
		expect(searchCatalogue([pack], "mil")).toEqual([pack]);
	});
});

describe("item-name suggestions", () => {
	const latte = { item_code: "HOT-42", item_name: "Vanilla Latte 250" };
	it.each(["vanila latte", "vanillla latte", "vanalla latte", "vanlila latte", "latte vanilla", "250 latte"])(
		"finds %s but requires an explicit selection", (query) => {
			expect(searchCatalogue([latte], query)).toEqual([latte]);
			expect(requiresManualSelection(latte, query)).toBe(true);
		},
	);
	it("keeps literal matches first, including server-resolved identifiers", () => {
		const literal = { item_code: "X", item_name: "Vanila Latte" };
		const tracked = { item_code: "Y", item_name: "Tea" };
		expect(searchCatalogue([latte, tracked, literal], "vanila latte", true)).toEqual([tracked, literal, latte]);
		expect(requiresManualSelection(literal, "vanila latte")).toBe(false);
	});
	it("does not guess short words, sizes, repeated words, codes or barcodes", () => {
		const item = { ...latte, barcode: "VANISH" };
		for (const query of ["lxt", "251 latte", "latte latte", "HOT-43", "vanash"]) {
			expect(searchCatalogue([item], query)).toEqual([]);
		}
	});
});
