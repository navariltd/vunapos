import { describe, expect, it } from "vitest";

import { soldBy, soldByLabel, soldByText } from "../soldBy";

describe("soldBy", () => {
	it("names the salespeople who sold the order, not the signed-in user", () => {
		const record = { waiter: "jane@x", waiter_name: "Jane Wanjiku", sales_person_names: ["Prisca", "Tracy Amani"] };
		expect(soldBy(record)).toEqual({ label: "Salesperson", names: ["Prisca", "Tracy Amani"] });
		expect(soldByLabel(record)).toBe("Prisca, Tracy Amani");
		expect(soldByText(record)).toBe("Salesperson: Prisca, Tracy Amani");
	});

	it("falls back to the waiter when no salesperson was recorded", () => {
		expect(soldByText({ waiter: "jane@x", waiter_name: "Jane Wanjiku", sales_person_names: [] })).toBe(
			"Waiter: Jane Wanjiku",
		);
		expect(soldByLabel({ waiter: "jane@x", waiter_name: null })).toBe("jane@x");
	});

	it("shows nothing when neither is known", () => {
		expect(soldBy({ waiter: null })).toBeNull();
		expect(soldByText(null)).toBeNull();
		expect(soldByLabel(undefined)).toBeNull();
	});
});
