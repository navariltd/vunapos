type SoldByFields = {
	sales_person_names?: string[] | null;
	waiter_name?: string | null;
	waiter?: string | null;
};

export type SoldBy = { label: "Salesperson" | "Waiter"; names: string[] };

export function soldBy(record: SoldByFields | null | undefined): SoldBy | null {
	if (!record) return null;
	if (record.sales_person_names?.length) return { label: "Salesperson", names: record.sales_person_names };
	const waiter = record.waiter_name || record.waiter;
	return waiter ? { label: "Waiter", names: [waiter] } : null;
}

// "Prisca, Tracy Amani", or the waiter's name when no salesperson was recorded.
export function soldByLabel(record: SoldByFields | null | undefined): string | null {
	return soldBy(record)?.names.join(", ") || null;
}

// "Salesperson: Prisca" or "Waiter: Jane Wanjiku".
export function soldByText(record: SoldByFields | null | undefined): string | null {
	const sold = soldBy(record);
	return sold ? `${sold.label}: ${sold.names.join(", ")}` : null;
}
