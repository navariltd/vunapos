/* global vunapos */
frappe.provide("vunapos.reporting");
vunapos.reporting.filters = () => [
	{
		fieldname: "company",
		label: __("Company"),
		fieldtype: "Link",
		options: "Company",
		reqd: 1,
		default: frappe.defaults.get_user_default("Company"),
	},
	{
		fieldname: "restaurant",
		label: __("Restaurant"),
		fieldtype: "Link",
		options: "Restaurant",
		reqd: 1,
		get_query: () => ({
			filters: { company: frappe.query_report.get_filter_value("company") },
		}),
	},
	{
		fieldname: "branch",
		label: __("Branch"),
		fieldtype: "Link",
		options: "Branch",
		reqd: 1,
		get_query: () => ({
			filters: { vunapos_company: frappe.query_report.get_filter_value("company") },
		}),
	},
	{
		fieldname: "from_datetime",
		label: __("From"),
		fieldtype: "Datetime",
		reqd: 1,
		default: frappe.datetime.get_today() + " 00:00:00",
	},
	{
		fieldname: "to_datetime",
		label: __("To (exclusive)"),
		fieldtype: "Datetime",
		reqd: 1,
		default: frappe.datetime.add_days(frappe.datetime.get_today(), 1) + " 00:00:00",
	},
];
vunapos.reporting.scope = (profile = false) => ({
	filters: {
		company: frappe.query_report.get_filter_value("company"),
		[profile ? "vunapos_restaurant" : "restaurant"]:
			frappe.query_report.get_filter_value("restaurant"),
		[profile ? "vunapos_branch" : "branch"]: frappe.query_report.get_filter_value("branch"),
	},
});
