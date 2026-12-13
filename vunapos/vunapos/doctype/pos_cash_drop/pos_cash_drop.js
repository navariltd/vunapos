/* global vunapos */
frappe.ui.form.on("POS Cash Drop", {
	refresh(frm) {
		if (
			frm.is_new() ||
			frm.doc.status !== "In safe" ||
			!frappe.user_roles.some((role) =>
				["Accounts Manager", "System Manager"].includes(role)
			) ||
			!frappe.model.can_create("Payment Entry") ||
			!frappe.model.can_submit("Payment Entry")
		) {
			return;
		}
		frm.add_custom_button(
			__("Bank Deposit"),
			async () => {
				await frappe.require("/assets/vunapos/js/cash_drop_deposit.js");
				vunapos.cash_drops.record_deposit([frm.doc], () => frm.reload_doc());
			},
			__("Create")
		);
		frm.page.set_inner_btn_group_as_primary(__("Create"));
	},
});
