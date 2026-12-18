import json
from pathlib import Path
from types import SimpleNamespace
from unittest.mock import patch

import frappe
from frappe.tests import IntegrationTestCase
from jinja2 import Environment

from vunapos.services.print_service import (
	NAMED_ONLY_PRINT_FORMATS,
	RESTAURANT_RECEIPTS,
	resolve_print_format,
)
from vunapos.utils import print_context

FORMATS = Path(__file__).parents[1] / "vunapos/print_format"


def load(folder):
	return json.loads((FORMATS / folder / f"{folder}.json").read_text())


def receipt_invoice(**values):
	"""An unsaved invoice: the receipt renders bills that are never inserted."""
	doc = frappe.get_doc(
		{
			"doctype": "Sales Invoice",
			"company": frappe.db.get_value("Company", {}, "name"),
			"currency": frappe.db.get_value("Company", {}, "default_currency") or "INR",
			"customer": "_Test Customer",
			"customer_name": "_Test Customer",
			"posting_date": "2026-12-18",
			"posting_time": "14:05:00",
			"items": [
				{"item_code": "Tea", "item_name": "Masala <b>Tea</b>", "qty": 2, "rate": 50, "amount": 100},
				{"item_code": "Cake", "item_name": "Cake", "qty": 1, "rate": 80, "amount": 80},
			],
			"taxes": [
				{
					"charge_type": "On Net Total",
					"description": "VAT",
					"rate": 16,
					"tax_amount": 24.83,
					"included_in_print_rate": 1,
				}
			],
			"total": 180,
			"grand_total": 180,
			"rounded_total": 180,
			**values,
		}
	)
	doc.name = values.get("name") or "RS-TEST-1"
	return doc


class TestRestaurantPrintFormats(IntegrationTestCase):
	def render(self, doc, context=None):
		# Render in Frappe's safe Jinja environment, as printing does; the hook's
		# database lookups are covered separately.
		context = frappe._dict(context or {})
		return frappe.render_template(
			load("restaurant_receipt")["html"],
			{"doc": doc, "vunapos_receipt_context": lambda receipt: context},
		)

	def test_formats_are_80mm_chrome_receipts_and_both_receipts_match(self):
		for folder in (
			"kitchen_order_ticket",
			"kiosk_order_slip",
			"restaurant_receipt",
			"restaurant_pos_receipt",
		):
			data = load(folder)
			self.assertEqual(data["pdf_generator"], "chrome", folder)
			self.assertEqual(data["paper_size"], "Receipt 80 mm", folder)
			self.assertEqual(data["standard"], "Yes", folder)
			self.assertEqual(data["module"], "VunaPOS", folder)
		sales, pos = load("restaurant_receipt"), load("restaurant_pos_receipt")
		self.assertEqual((sales["doc_type"], pos["doc_type"]), ("Sales Invoice", "POS Invoice"))
		self.assertEqual(sales["html"], pos["html"], "Edit both restaurant receipts together.")
		self.assertEqual(sales["css"], pos["css"], "Edit both restaurant receipts together.")
		self.assertEqual(RESTAURANT_RECEIPTS, {"Sales Invoice": sales["name"], "POS Invoice": pos["name"]})

	def test_retail_sales_never_fall_back_to_a_restaurant_receipt(self):
		for doctype, receipt in RESTAURANT_RECEIPTS.items():
			self.assertIn(receipt, NAMED_ONLY_PRINT_FORMATS)
			self.assertNotEqual(resolve_print_format(doctype), receipt)
			self.assertEqual(resolve_print_format(doctype, restaurant=True), receipt)
			self.assertEqual(resolve_print_format(doctype, "Standard", restaurant=True), "Standard")

	def test_disabled_restaurant_receipt_falls_back_to_the_usual_default(self):
		frappe.db.set_value("Print Format", "Restaurant Receipt", "disabled", 1)
		try:
			self.assertEqual(
				resolve_print_format("Sales Invoice", restaurant=True), resolve_print_format("Sales Invoice")
			)
		finally:
			frappe.db.set_value("Print Format", "Restaurant Receipt", "disabled", 0)

	def test_unpaid_bill_is_marked_and_escapes_item_names(self):
		html = self.render(
			receipt_invoice(),
			{
				"is_restaurant": True,
				"restaurant": "Cafe <One>",
				"order_number": 42,
				"service_type": "Dine In",
				"tables": "T4",
				"guests": 3,
				"served_by": "Jane",
			},
		)
		for text in ("Cafe &lt;One&gt;", ">42<", "Dine In · Table T4 · 3 guests", "Unpaid · not a receipt"):
			self.assertIn(text, html)
		self.assertIn("Masala &lt;b&gt;Tea&lt;/b&gt;", html)
		self.assertNotIn("<b>Tea</b>", html)
		self.assertIn("Amount due", html)
		self.assertIn("Includes VAT 16%", html)
		self.assertIn("Please pay your server or at the counter.", html)
		self.assertNotIn("rcpt-paid", html)

	def test_paid_receipt_lists_payments_and_change(self):
		doc = receipt_invoice(
			name="SINV-1", docstatus=1, paid_amount=200, change_amount=20, outstanding_amount=0
		)
		doc.append("payments", {"mode_of_payment": "Cash", "amount": 200})
		html = self.render(doc, {"is_restaurant": True, "cashier": "Cashier One"})
		for text in ("Receipt", "SINV-1", "Cash", "Change", "Cashier One", "rcpt-paid"):
			self.assertIn(text, html)
		self.assertNotIn("not a receipt", html)

	def test_credit_note_and_retail_receipts(self):
		html = self.render(receipt_invoice(name="SINV-2", docstatus=1, is_return=1, return_against="SINV-1"))
		self.assertIn("Credit Note", html)
		self.assertIn("SINV-1", html)
		self.assertIn("Thank you for your purchase!", html)
		self.assertNotIn("rcpt-paid", html)

	def test_receipt_context_reads_order_choices_and_add_ons(self):
		rows = [
			frappe._dict(
				name="so-1",
				vunapos_modifiers=json.dumps(
					[{"label": "Large"}, {"label": "Cheese", "addon_item": "CHEESE"}, "bad"]
				),
				vunapos_parent_line_id=None,
			),
			frappe._dict(name="so-2", vunapos_modifiers="not json", vunapos_parent_line_id="line-1"),
		]
		with patch.object(print_context.frappe, "get_all", return_value=rows) as get_all:
			lines = print_context._order_lines(["so-1", None, "so-2"])
		get_all.assert_called_once()
		self.assertEqual(lines["so-1"], {"addon": False, "modifiers": ["Large"]})
		self.assertEqual(lines["so-2"], {"addon": True, "modifiers": []})
		self.assertEqual(print_context._order_lines([None]), {})


class TestKitchenTicketTemplate(IntegrationTestCase):
	def test_ticket_shows_order_number_guests_and_salesperson(self):
		template = Environment(autoescape=False).from_string(load("kitchen_order_ticket")["html"])
		doc = SimpleNamespace(
			station_label="Grill",
			name="KOT-9",
			status="Sent",
			restaurant="Restaurant A",
			branch="Branch A",
			sales_order="SO-9",
			service_type="Dine In",
			table_labels="T4",
			sent_at="2026-12-18 14:05:00",
			waiter="waiter@example.com",
			sent_by="waiter@example.com",
			items=[
				SimpleNamespace(
					line_id="a",
					parent_line_id=None,
					qty=2,
					uom="Nos",
					item_name="Burger",
					note="",
					modifiers="[]",
				)
			],
			print_delivery=SimpleNamespace(kind="New", attempt=1),
		)
		html = template.render(
			doc=doc,
			_=lambda value: value,
			frappe=SimpleNamespace(
				utils=SimpleNamespace(parse_json=json.loads, get_system_timezone=lambda: "Africa/Nairobi")
			),
			vunapos_kitchen_ticket_context=lambda ticket: {
				"order_number": 42,
				"guests": 3,
				"served_by": "Jane <Doe>",
			},
		)
		for text in (
			"<span>T4</span>",
			"<span>42</span>",
			"Dine In · 3 guests",
			"Jane &lt;Doe&gt;",
			'kot-clock">14:05<',
			"1 dish",
			"New · KITCHEN DISPATCH",
		):
			self.assertIn(text, html)
		self.assertNotIn("waiter@example.com", html)
		self.assertNotIn("kot-cancelled", html)

	def test_add_on_whose_dish_is_on_another_ticket_prints_on_its_own(self):
		template = Environment(autoescape=False).from_string(load("kitchen_order_ticket")["html"])
		doc = SimpleNamespace(
			station_label="Grill",
			name="KOT-9",
			status="Sent",
			restaurant="Restaurant A",
			branch="Branch A",
			sales_order="SO-9",
			service_type="Takeaway",
			table_labels="",
			sent_at="2026-12-18 14:05:00",
			waiter="",
			sent_by="",
			items=[
				SimpleNamespace(
					line_id="b",
					parent_line_id="elsewhere",
					qty=1,
					uom="Nos",
					item_name="Cheese",
					note="",
					modifiers="[]",
				)
			],
			print_delivery=SimpleNamespace(kind="New", attempt=1),
		)
		html = template.render(
			doc=doc,
			_=lambda value: value,
			frappe=SimpleNamespace(
				utils=SimpleNamespace(parse_json=json.loads, get_system_timezone=lambda: "Africa/Nairobi")
			),
		)
		self.assertIn("Add-on: Cheese", html)
		self.assertIn("<span>Takeaway</span>", html)
		self.assertIn("1 dish", html)
