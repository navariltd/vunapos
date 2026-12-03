/* global vunapos */
frappe.query_reports["Restaurant Shift Summary"] = {
	filters: [
		...vunapos.reporting.filters(),
		{
			fieldname: "pos_profile",
			label: __("POS Profile"),
			fieldtype: "Link",
			options: "POS Profile",
			get_query: () => vunapos.reporting.scope(true),
		},
		{
			fieldname: "user",
			label: __("User"),
			fieldtype: "Link",
			options: "User",
		},
		{
			fieldname: "pos_opening_entry",
			label: __("POS Opening Entry"),
			fieldtype: "Link",
			options: "POS Opening Entry",
		},
		{
			fieldname: "employee_role",
			label: __("Employee Role"),
			fieldtype: "Select",
			options: "All\nWaiter\nCashier\nChef",
			default: "All",
		},
		{
			fieldname: "include_pin_attribution",
			label: __("Include PIN Attribution"),
			fieldtype: "Check",
			default: 0,
		},
	],
	formatter(value, row, column, data, default_formatter) {
		const formatted = default_formatter(value, row, column, data);
		if (
			(column.fieldname === "total_variance" ||
				/^payment_\d+_diff$/.test(column.fieldname)) &&
			data?.[column.fieldname] != null
		) {
			const amount = Number(data[column.fieldname]);
			const color =
				data.has_discrepancy || amount < 0 ? "red" : amount === 0 ? "green" : "orange";
			return `<span class="text-${color}">${formatted}</span>`;
		}
		return formatted;
	},
};
