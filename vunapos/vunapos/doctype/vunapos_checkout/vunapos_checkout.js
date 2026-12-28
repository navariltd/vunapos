frappe.ui.form.on("VunaPOS Checkout", {
	refresh(frm) {
		frm.set_intro(frm.doc.__onload?.cancellation_notice || "", "orange");
		if (["Failed", "Requires Review"].includes(frm.doc.status)) {
			frm.set_intro(
				frappe.utils.escape_html(
					frm.doc.last_error ||
						__(
							"Review the linked invoice before retrying. Do not collect payment again."
						)
				),
				"red"
			);
		}
		if (frm.doc.__onload?.can_recover_submission) {
			frm.add_custom_button(__("Retry submission"), () => {
				frappe.prompt(
					{
						fieldname: "reason",
						fieldtype: "Small Text",
						label: __("What was corrected?"),
						reqd: 1,
					},
					async ({ reason }) => {
						if (frm.__recovering_submission) return;
						frm.__recovering_submission = true;
						try {
							await frappe.call({
								method: "vunapos.vunapos.doctype.vunapos_checkout.vunapos_checkout.recover_submission",
								args: { checkout: frm.doc.name, reason },
								freeze: true,
								freeze_message: __("Queueing submission…"),
							});
							frappe.show_alert({
								message: __(
									"Submission queued. Payment will not be collected again."
								),
								indicator: "orange",
							});
							await frm.reload_doc();
						} finally {
							frm.__recovering_submission = false;
						}
					},
					__("Retry checkout submission"),
					__("Queue retry")
				);
			});
		}
	},
});
