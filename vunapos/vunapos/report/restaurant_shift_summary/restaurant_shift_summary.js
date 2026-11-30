frappe.query_reports["Restaurant Shift Summary"] = {
	filters: [
		{
			fieldname: "company",
			label: __("Company"),
			default: frappe.defaults.get_user_default("Company"),
			fieldtype: "Link",
			options: "Company",
			reqd: 1,
		},
		{
			fieldname: "restaurant",
			label: __("Restaurant"),
			fieldtype: "Link",
			options: "Restaurant",
			reqd: 1,
		},
		{
			fieldname: "branch",
			label: __("Branch"),
			fieldtype: "Link",
			options: "Branch",
			reqd: 1,
		},
		{
			fieldname: "from_datetime",
			label: __("From"),
			default: frappe.datetime.get_today() + " 00:00:00",
			fieldtype: "Datetime",
			reqd: 1,
		},
		{
			fieldname: "to_datetime",
			label: __("To (exclusive)"),
			default: frappe.datetime.add_days(frappe.datetime.get_today(), 1) + " 00:00:00",
			fieldtype: "Datetime",
			reqd: 1,
		},
		{
			fieldname: "pos_profile",
			label: __("POS Profile"),
			fieldtype: "Link",
			options: "POS Profile",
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
			const color = amount < 0 ? "red" : amount === 0 ? "green" : "orange";
			return `<span class="text-${color}">${formatted}</span>`;
		}
		return formatted;
	},
};
