frappe.query_reports["Order and Kitchen Performance"] = {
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
			fieldname: "kitchen_station",
			label: __("Kitchen Station"),
			fieldtype: "Link",
			options: "Kitchen Station",
		},
		{
			fieldname: "service_type",
			label: __("Service Type"),
			fieldtype: "Link",
			options: "Restaurant Service Type",
		},
		{
			fieldname: "sla_target_mins",
			label: __("SLA Target (mins)"),
			fieldtype: "Float",
			default: 15,
		},
	],
	formatter(value, row, column, data, default_formatter) {
		const formatted = default_formatter(value, row, column, data);
		if (column.fieldname === "sla_hit_pct" && data?.sla_hit_pct != null) {
			const color =
				data.sla_hit_pct >= 85 ? "green" : data.sla_hit_pct >= 70 ? "orange" : "red";
			return `<span class="text-${color}">${formatted}</span>`;
		}
		return formatted;
	},
};
