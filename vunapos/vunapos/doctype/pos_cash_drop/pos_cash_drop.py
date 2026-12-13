import frappe
from frappe import _
from frappe.model.document import Document


class POSCashDrop(Document):
	def validate(self):
		if not self.is_new() or not self.flags.cash_handover:
			frappe.throw(_("Record cash drops from the POS shift."))

	def on_trash(self):
		frappe.throw(_("Reverse the linked transfer instead of deleting a cash drop."))
