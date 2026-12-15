/* global vunapos */
frappe.listview_settings["POS Cash Drop"] = {
	add_fields: ["pos_profile", "status", "amount", "currency", "company", "safe_account"],
	onload(list) {
		list.page.add_actions_menu_item(__("Record bank deposit"), async () => {
			const rows = list.get_checked_items();
			await frappe.require("/assets/vunapos/js/cash_drop_deposit.js");
			vunapos.cash_drops.record_deposit(rows, () => list.refresh());
		});
	},
};
