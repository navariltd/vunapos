// Copyright (c) 2025, Navari Limited and contributors
// For license information, please see license.txt

frappe.query_reports["VunaPOS Daily Sales Report"] = {
	filters: [
		{
			fieldname: "company",
			label: __("Company"),
			fieldtype: "Link",
			options: "Company",
			reqd: 1,
			default: frappe.defaults.get_user_default("Company"),
		},
		{
			fieldname: "source_document",
			label: __("Source Document"),
			fieldtype: "Select",
			options: "Sales Invoice\nPOS Invoice",
			reqd: 1,
			default: "Sales Invoice",
			on_change: function () {
				frappe.query_report.refresh();
			},
		},
		{
			fieldname: "view_mode",
			label: __("View Mode"),
			fieldtype: "Select",
			options:
				"Item Summary\nBy Table\nBy Service Type\nBy Sales Person\nOrder / Audit Detail",
			reqd: 1,
			default: "Item Summary",
			on_change: function () {
				const view_mode = frappe.query_report.get_filter_value("view_mode");
				const current_status = frappe.query_report.get_filter_value("status");

				if (view_mode === "Order / Audit Detail") {
					if (current_status !== "All (incl. Cancelled)") {
						frappe.query_report.set_filter_value("status", "All (incl. Cancelled)");
						return;
					}
				} else if (
					current_status === "All (incl. Cancelled)" ||
					current_status === "Cancelled Only"
				) {
					frappe.query_report.set_filter_value("status", "Submitted");
					return;
				}

				frappe.query_report.refresh();
			},
		},
		{
			fieldname: "status",
			label: __("Status"),
			fieldtype: "Select",
			options: "Submitted\nAll (incl. Cancelled)\nCancelled Only",
			reqd: 1,
			default: "Submitted",
		},
		{
			fieldname: "from_date",
			label: __("From Date"),
			fieldtype: "Date",
			reqd: 1,
			default: frappe.datetime.get_today(),
		},
		{
			fieldname: "from_time",
			label: __("From Time"),
			fieldtype: "Time",
			default: "00:00:00",
			reqd: 1,
		},
		{
			fieldname: "to_date",
			label: __("To Date"),
			fieldtype: "Date",
			reqd: 1,
			default: frappe.datetime.get_today(),
		},
		{
			fieldname: "to_time",
			label: __("To Time"),
			fieldtype: "Time",
			default: "23:59:59",
			reqd: 1,
		},
		{
			fieldname: "user",
			label: __("Cashier"),
			fieldtype: "Link",
			options: "User",
			get_query: function () {
				return {
					filters: {
						enabled: 1,
					},
				};
			},
		},
		{
			fieldname: "pos_profile",
			label: __("POS Profile"),
			fieldtype: "Link",
			options: "POS Profile",
			get_query: function () {
				const company = frappe.query_report.get_filter_value("company");
				return company ? { filters: { company: company } } : {};
			},
		},
		{
			fieldname: "sales_person",
			label: __("Sales Person"),
			fieldtype: "Link",
			options: "Sales Person",
		},
		{
			fieldname: "service_type",
			label: __("Service Type"),
			fieldtype: "Select",
			options: "",
		},
		{
			fieldname: "table",
			label: __("Table"),
			fieldtype: "Select",
			options: "",
		},
		{
			fieldname: "item_group",
			label: __("Item Group"),
			fieldtype: "Link",
			options: "Item Group",
		},
		{
			fieldname: "item_code",
			label: __("Item Code"),
			fieldtype: "Link",
			options: "Item",
			get_query: function () {
				const item_group = frappe.query_report.get_filter_value("item_group");
				return item_group ? { filters: { item_group: item_group } } : {};
			},
		},
	],

	onload: function (report) {
		frappe.call({
			method: "vunapos.vunapos.report.vunapos_daily_sales_report.vunapos_daily_sales_report.get_filter_options",
			args: {
				company: report.get_filter_value("company"),
			},
			callback: function (r) {
				if (!r || !r.message) {
					return;
				}
				const service_type_filter = report.get_filter("service_type");
				if (service_type_filter) {
					service_type_filter.df.options = [""].concat(r.message.service_types || []);
					service_type_filter.set_options();
				}
				const table_filter = report.get_filter("table");
				if (table_filter) {
					table_filter.df.options = [""].concat(r.message.tables || []);
					table_filter.set_options();
				}
			},
		});
	},

	formatter: function (value, row, column, data, default_formatter) {
		value = default_formatter(value, row, column, data);

		if (data && column.fieldname === "status" && !data.is_grand_total) {
			if (data.status === "Submitted") {
				value = `<span class="indicator-pill green">${value}</span>`;
			} else if (data.status && data.status.indexOf("Cancelled") !== -1) {
				value = `<span class="indicator-pill red">${value}</span>`;
			}
		}

		// Bold the entire row if it's a group row and hide rate field
		if (data && data.is_group == 1) {
			value = `<b>${value}</b>`;

			if (column.fieldname === "rate") {
				return "";
			}
		}

		// Special formatting for grand total row
		if (data && data.is_grand_total == 1) {
			value = `<b><span>${value}</span></b>`;

			if (column.fieldname === "rate") {
				return "";
			}
		}

		return value;
	},
};
