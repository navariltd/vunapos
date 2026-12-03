frappe.ui.form.on("VunaPOS Checkout", {
	refresh(frm) {
		frm.set_intro(frm.doc.__onload?.cancellation_notice || "", "orange");
	},
});
