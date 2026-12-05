frappe.listview_settings["POS Cash Drop"] = {
	add_fields: ["pos_profile", "status", "amount", "currency", "company", "safe_account"],
	onload(list) {
		list.page.add_actions_menu_item(__("Record bank deposit"), () => {
			const rows = list.get_checked_items();
			const first = rows[0];
			if (
				!first ||
				rows.some(
					(row) =>
						row.status !== "In safe" ||
						row.safe_account !== first.safe_account ||
						row.company !== first.company
				)
			) {
				frappe.msgprint(__("Select cash drops waiting in the same company safe."));
				return;
			}
			const amount = rows.reduce((sum, row) => sum + Number(row.amount), 0);
			const bytes = crypto.getRandomValues(new Uint8Array(16));
			bytes[6] = (bytes[6] & 15) | 64;
			bytes[8] = (bytes[8] & 63) | 128;
			const hex = Array.from(bytes, (byte) => byte.toString(16).padStart(2, "0")).join("");
			const key = [
				hex.slice(0, 8),
				hex.slice(8, 12),
				hex.slice(12, 16),
				hex.slice(16, 20),
				hex.slice(20),
			].join("-");
			frappe.prompt(
				[
					{
						fieldname: "pos_profile",
						fieldtype: "Link",
						options: "POS Profile",
						label: __("Deposit using POS Profile"),
						default: first.pos_profile,
						reqd: 1,
						get_query: () => ({
							filters: {
								company: first.company,
								vunapos_drop_safe: first.safe_account,
								vunapos_enable_cash_drops: 1,
								disabled: 0,
							},
						}),
					},
					{
						fieldname: "reference",
						fieldtype: "Data",
						label: __("Bank slip reference"),
						reqd: 1,
					},
				],
				async (values) => {
					const result = await frappe.call({
						method: "vunapos.api.cash_drops.record_deposit",
						args: { ...values, drops: rows.map((row) => row.name), request_id: key },
						freeze: true,
					});
					frappe.show_alert({
						message: __("Bank deposit recorded: {0}", [result.message]),
						indicator: "green",
					});
					list.refresh();
				},
				__("Bank {0} from {1}", [
					format_currency(amount, first.currency),
					first.safe_account,
				]),
				__("Record deposit")
			);
		});
	},
};
