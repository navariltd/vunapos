/* global vunapos */
frappe.query_reports["Kitchen Exceptions and Waste"] = {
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
	],
	formatter(value, row, column, data, default_formatter) {
		const formatted = default_formatter(value, row, column, data);
		if (["exception_type", "outcome"].includes(column.fieldname)) {
			const color =
				data?.exception_type === "Error" || data?.outcome === "Failed" ? "red" : "orange";
			return `<span class="indicator-pill ${color}">${formatted}</span>`;
		}
		return formatted;
	},
};
