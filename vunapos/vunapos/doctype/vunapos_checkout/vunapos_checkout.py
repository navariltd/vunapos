import frappe
from frappe import _
from frappe.model.document import Document


def on_doctype_update():
	frappe.db.add_unique("VunaPOS Checkout", ["reference_doctype", "reference_name"])


class VunaPOSCheckout(Document):
	def onload(self):
		"""Display current accounting documents without changing the checkout's posting history."""
		if self.reference_doctype != "Sales Invoice":
			return
		invoices = (
			frappe.get_list(
				"Sales Invoice", filters={"name": self.reference_name}, fields=["docstatus"], limit=1
			)
			if frappe.has_permission("Sales Invoice", "read")
			else []
		)
		names = {row.payment_entry for row in self.tenders if row.payment_entry}
		entries = []
		if names:
			can_read_entries = frappe.has_permission("Payment Entry", "read")
			if can_read_entries:
				entries = frappe.get_list(
					"Payment Entry",
					filters={"name": ["in", list(names)]},
					fields=["name", "docstatus"],
					limit=len(names),
				)
		statuses = {entry.name: entry.docstatus for entry in entries}
		labels = {0: _("Draft"), 1: _("Submitted"), 2: _("Cancelled")}
		invoice_state = invoices[0].docstatus if invoices else None
		can_recover = invoice_state == 0 and self.status in ("Failed", "Requires Review")
		if can_recover:
			for permission in ("read", "write", "submit"):
				allowed = frappe.has_permission("Sales Invoice", permission, doc=self.reference_name)
				if not allowed:
					can_recover = False
					break
		self.set_onload(
			"can_recover_submission",
			can_recover,
		)
		self.invoice_status = labels.get(invoice_state, _("Unavailable"))
		for row in self.tenders:
			row.payment_entry_status = (
				labels.get(statuses.get(row.payment_entry), _("Unavailable"))
				if row.payment_entry
				else _("Not posted")
			)

		notice = None
		if invoice_state == 2 and 1 in statuses.values():
			notice = _(
				"This invoice is cancelled, but a linked Payment Entry is still submitted. Review the receipt before deciding whether to reverse it."
			)
		elif invoice_state == 1 and 2 in statuses.values():
			notice = _(
				"A linked Payment Entry was cancelled. Check the invoice's current outstanding balance."
			)
		self.set_onload("cancellation_notice", notice)

	def validate(self):
		if not self.is_new() or not self.flags.from_checkout_service:
			frappe.throw(_("Checkout instructions cannot be edited."))
		if self.reference_doctype not in ("Sales Invoice", "POS Invoice", "Sales Order"):
			frappe.throw(_("Unsupported checkout transaction type."))

	def on_trash(self):
		frappe.throw(_("Checkout records cannot be deleted."))


@frappe.whitelist(methods=["POST"])
def recover_submission(checkout: str, reason: str):
	from vunapos.services.checkout_queue_service import recover_checkout_submission

	return recover_checkout_submission(checkout, reason)
