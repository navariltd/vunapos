import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import * as apiClient from "../apiClient";
import { applyDelta, hydrate, refreshPaymentModes } from "../cacheEngine";
import { useRuntimeCacheStore } from "../stores/runtimeCacheStore";
import { db } from "../db";
import { META_KEYS, metaRepository } from "../repositories/metaRepository";
import type { BootstrapPayload } from "../types";

function makeBootstrap(overrides: Partial<BootstrapPayload> = {}): BootstrapPayload {
	return {
		server_time: "2026-07-10 08:00:00",
		bootstrap_version: 1,
		mode: "full",
		pos_profile: { name: "Test Profile", company: "Test Co" },
		pos_session: {
			has_opening_entry: true,
			opening_entry: "OPEN-1",
			cashier: "cashier@example.com",
			pos_profile: "Test Profile",
			ready: true,
			status: "OPEN",
			opened_at: "2026-07-10 07:00:00",
			verified_at: "2026-07-10 08:00:00",
		},
		items: [{ item_code: "ITEM-1", item_name: "Item One", modified: "2026-07-10 08:00:00" }],
		customers: [
			{ customer: "CUST-1", customer_name: "Customer One", modified: "2026-07-10 08:00:00" },
		],
		tax_templates: [],
		item_tax_templates: [],
		tax_settings: {
			add_taxes_from_item_tax_template: false,
			add_taxes_from_taxes_and_charges_template: true,
		},
		payment_modes: [{ mode_of_payment: "Cash", default: true }],
		...overrides,
	};
}

beforeEach(async () => {
	await Promise.all([
		db.items.clear(),
		db.customers.clear(),
		db.taxTemplates.clear(),
		db.paymentModes.clear(),
		db.profile.clear(),
		db.meta.clear(),
	]);
});

afterEach(() => {
	vi.restoreAllMocks();
});

describe("hydrate", () => {
	it("updates checkout choices without touching catalogue rows, revision or sync time", async () => {
		const initial = makeBootstrap();
		const full = vi.spyOn(apiClient, "fetchBootstrap").mockResolvedValueOnce(initial);
		await hydrate("Test Profile");
		const revision = useRuntimeCacheStore.getState().revision;
		const modes = [{mode_of_payment: "Card", default: true}];
		vi.spyOn(apiClient, "fetchBootstrapConfig").mockResolvedValue({
			...initial, server_time: "later", payment_modes: modes,
			pos_profile: {...initial.pos_profile, modes_of_payment: modes},
		});
		await refreshPaymentModes("Test Profile");
		expect(full).toHaveBeenCalledTimes(1);
		expect(await db.paymentModes.toArray()).toEqual(modes);
		expect(db.profile.first()?.modes_of_payment).toEqual(modes);
		expect(await db.items.toArray()).toEqual(initial.items);
		expect(await db.customers.toArray()).toEqual(initial.customers);
		expect(useRuntimeCacheStore.getState().revision).toBe(revision);
		expect(await metaRepository.get(META_KEYS.lastDeltaSync)).toBe(initial.server_time);
	});
	it("writes the full snapshot atomically and records sync meta", async () => {
		const payload = makeBootstrap();
		vi.spyOn(apiClient, "fetchBootstrap").mockResolvedValue(payload);

		await hydrate("Test Profile");

		expect(await db.items.count()).toBe(1);
		expect(await db.customers.count()).toBe(1);
		expect(await db.paymentModes.count()).toBe(1);
		expect(await db.profile.count()).toBe(1);
		expect(await metaRepository.get(META_KEYS.lastFullSync)).toBe(payload.server_time);
		expect(await metaRepository.get(META_KEYS.lastDeltaSync)).toBe(payload.server_time);
		expect(await metaRepository.get(META_KEYS.bootstrapVersion)).toBe(1);
	});

	it("rejects and verifies nothing before hydrate() is even attempted when items are empty", async () => {
		vi.spyOn(apiClient, "fetchBootstrap").mockResolvedValue(makeBootstrap({ items: [] }));

		await expect(hydrate("Test Profile")).rejects.toThrow(/no sellable items/i);
		expect(await db.items.count()).toBe(0);
	});

});

describe("applyDelta", () => {
	it("replaces the old catalogue when the profile restricts sales to a group with no items", async () => {
		const initial = makeBootstrap();
		const restricted = makeBootstrap({pos_profile: {...initial.pos_profile, item_groups: ["Ghee"]}, items: []});
		vi.spyOn(apiClient, "fetchBootstrap").mockResolvedValueOnce(initial)
			.mockResolvedValueOnce({...restricted, mode: "delta"}).mockResolvedValueOnce(restricted);
		await hydrate("Test Profile");
		await applyDelta("Test Profile");
		expect(await db.items.count()).toBe(0);
		expect(await metaRepository.get(META_KEYS.catalogueItemGroups)).toEqual(["Ghee"]);
	});
	it("shares a concurrent refresh for the same POS Profile", async () => {
		vi.spyOn(apiClient, "fetchBootstrap").mockResolvedValueOnce(makeBootstrap());
		await hydrate("Test Profile");

		let resolveDelta!: (payload: BootstrapPayload) => void;
		const deltaRequest = new Promise<BootstrapPayload>((resolve) => { resolveDelta = resolve; });
		const spy = vi.spyOn(apiClient, "fetchBootstrap").mockReturnValue(deltaRequest);
		const first = applyDelta("Test Profile");
		const second = applyDelta("Test Profile");

		expect(first).toBe(second);
		expect(spy).toHaveBeenCalledTimes(1);
		resolveDelta(makeBootstrap({ mode: "delta", server_time: "2026-07-10 09:00:00" }));
		await first;
	});

	it("falls back to a full hydrate when there is no prior sync to delta against", async () => {
		const spy = vi.spyOn(apiClient, "fetchBootstrap").mockResolvedValue(makeBootstrap());

		await applyDelta("Test Profile");

		expect(spy).toHaveBeenCalledWith("Test Profile");
		expect(await db.items.count()).toBe(1);
	});

	it("upserts changed rows and evicts deleted rows without touching untouched rows", async () => {
		vi.spyOn(apiClient, "fetchBootstrap").mockResolvedValueOnce(
			makeBootstrap({
				items: [
					{ item_code: "ITEM-1", item_name: "Item One", modified: "2026-07-10 08:00:00" },
					{ item_code: "ITEM-2", item_name: "Item Two (doomed)", modified: "2026-07-10 08:00:00" },
				],
			}),
		);
		await hydrate("Test Profile");

		const deltaSpy = vi.spyOn(apiClient, "fetchBootstrap").mockResolvedValueOnce({
			...makeBootstrap(),
			mode: "delta",
			server_time: "2026-07-10 10:00:00",
			items: [{ item_code: "ITEM-1", item_name: "Item One (renamed)", modified: "2026-07-10 10:00:00" }],
			customers: [],
			deleted: { Item: ["ITEM-2"], Customer: [] },
		});

		await applyDelta("Test Profile");

		expect(deltaSpy).toHaveBeenCalledWith("Test Profile", "2026-07-10 08:00:00");
		const items = await db.items.toArray();
		expect(items.map((row) => row.item_code).sort()).toEqual(["ITEM-1"]);
		expect(items[0].item_name).toBe("Item One (renamed)");
		expect(await metaRepository.get(META_KEYS.lastDeltaSync)).toBe("2026-07-10 10:00:00");
	});

	it("re-hydrates fully instead of trusting a delta when bootstrap_version has bumped", async () => {
		vi.spyOn(apiClient, "fetchBootstrap").mockResolvedValueOnce(makeBootstrap({ bootstrap_version: 1 }));
		await hydrate("Test Profile");

		const bumped = makeBootstrap({ bootstrap_version: 2, items: [{ item_code: "ITEM-9", item_name: "Fresh Catalog Item", modified: "2026-07-10 11:00:00" }] });
		vi.spyOn(apiClient, "fetchBootstrap").mockResolvedValueOnce(bumped).mockResolvedValueOnce(bumped);

		await applyDelta("Test Profile");

		expect(await metaRepository.get(META_KEYS.bootstrapVersion)).toBe(2);
		const items = await db.items.toArray();
		expect(items.map((row) => row.item_code)).toEqual(["ITEM-9"]);
	});

	it("re-hydrates fully when the profile's Customer Groups change", async () => {
		vi.spyOn(apiClient, "fetchBootstrap").mockResolvedValueOnce(makeBootstrap());
		await hydrate("Test Profile");

		const regrouped = makeBootstrap({
			pos_profile: { name: "Test Profile", company: "Test Co", customer_groups: ["Retail"] },
			customers: [{ customer: "CUST-2", customer_name: "Retail Customer", customer_group: "Retail", modified: "2026-07-10 11:00:00" }],
		});
		const spy = vi.spyOn(apiClient, "fetchBootstrap")
			.mockResolvedValueOnce({ ...regrouped, mode: "delta", customers: [] })
			.mockResolvedValueOnce(regrouped);

		await applyDelta("Test Profile");

		expect(spy).toHaveBeenLastCalledWith("Test Profile");
		expect((await db.customers.toArray()).map((row) => row.customer)).toEqual(["CUST-2"]);
	});

	it("applies a plain delta when the Customer Groups are unchanged", async () => {
		const grouped = { name: "Test Profile", company: "Test Co", customer_groups: ["Retail"] };
		vi.spyOn(apiClient, "fetchBootstrap").mockResolvedValueOnce(makeBootstrap({ pos_profile: grouped }));
		await hydrate("Test Profile");

		const spy = vi.spyOn(apiClient, "fetchBootstrap").mockResolvedValueOnce({
			...makeBootstrap({ pos_profile: grouped }),
			mode: "delta",
			server_time: "2026-07-10 10:00:00",
			items: [],
			customers: [],
			deleted: { Item: [], Customer: ["CUST-1"] },
		});

		await applyDelta("Test Profile");

		expect(spy).toHaveBeenLastCalledWith("Test Profile", "2026-07-10 08:00:00");
		expect(await db.customers.count()).toBe(0);
	});
});
