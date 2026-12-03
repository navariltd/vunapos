/* global vunapos */
frappe.query_reports["Order and Kitchen Performance"] = {
	filters: [
		...vunapos.reporting.filters(),
		{
			fieldname: "kitchen_station",
			label: __("Kitchen Station"),
			fieldtype: "Link",
			options: "Kitchen Station",
			get_query: () => vunapos.reporting.scope(),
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
			const color = data.sla_indicator || "gray";
			return `<span class="text-${color}">${formatted}</span>`;
		}
		return formatted;
	},
};
